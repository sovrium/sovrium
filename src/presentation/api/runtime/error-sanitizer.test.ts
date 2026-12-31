/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  AccountGoneError,
  BusinessRuleViolationError,
  DatabaseError,
  FieldFormatViolationError,
  OrganizationErasingError,
  RecordEventDepthLimitError,
} from '@/domain/errors'
import { getStatusCode, sanitizeError, statusOf } from './error-sanitizer'

/**
 * The `details` wire contract.
 *
 * The published OpenAPI contract declares `details` as an array of strings,
 * while the internal `ValidationError` carries `{ record, field, error }[]`.
 * The sanitizer projects one onto the other.
 *
 * These tests pin the projection, because the type alone cannot: the input is
 * `unknown[]` by design, so only a runtime assertion proves the output is
 * `string[]`.
 */

describe('sanitizeError — the author of a write has no account any more', () => {
  const GONE = {
    error: 'Unauthorized',
    code: 'UNAUTHORIZED',
    message: 'This account no longer exists. Nothing was saved.',
  } as const

  test.each([
    ['as the write throws it', new AccountGoneError()],
    ['as the cause of a database failure', new DatabaseError('Failed', new AccountGoneError())],
    [
      'under a failure that has an answer of its own',
      Object.assign(new Error('Value refused', { cause: new AccountGoneError() }), {
        _tag: 'ValidationError',
      }),
    ],
  ])('answers 401 %s', (_how, error) => {
    const answer = sanitizeError(error)
    expect(answer).toEqual(GONE)
    expect(statusOf(answer)).toBe(401)
  })
})

describe('a write in an organisation being erased', () => {
  test.each([
    ['as the write throws it', new OrganizationErasingError()],
    [
      'under a failure that has an answer of its own',
      Object.assign(new Error('Value refused', { cause: new OrganizationErasingError() }), {
        _tag: 'ValidationError',
      }),
    ],
  ])('answers the 404 of what is not there %s', (_how, error) => {
    const answer = sanitizeError(error)
    expect(answer).toEqual({
      ...{ error: 'Not Found', code: 'NOT_FOUND', message: 'Resource not found' },
    })
    expect(statusOf(answer)).toBe(404)
  })
})

/** Minimal stand-in for the tagged errors the sanitizer switches on. */
const validationError = (message: string, details: readonly unknown[]) => ({
  _tag: 'ValidationError',
  message,
  details,
})

describe('sanitizeError — details wire contract', () => {
  test('projects the batch validation entry shape to "field: error"', () => {
    const result = sanitizeError(
      validationError('Validation failed: Required field is missing', [
        { record: 0, field: 'title', error: 'Required field is missing' },
      ])
    )

    expect(result.code).toBe('VALIDATION_ERROR')
    expect(result.details).toEqual(['title: Required field is missing'])
  })

  test('every projected element is a string, whatever the input shape', () => {
    const result = sanitizeError(
      validationError('mixed', [
        'already a string',
        { record: 0, field: 'email', error: 'Invalid email format' },
        { record: 1, error: 'no field key' },
      ])
    )

    expect(result.details).toBeDefined()
    for (const entry of result.details ?? []) {
      expect(typeof entry).toBe('string')
    }
  })

  test('drops entries it cannot render rather than emitting "[object Object]"', () => {
    const result = sanitizeError(validationError('opaque', [{ unexpected: 'shape' }, 42, null]))

    // Nothing renderable, but the KEY survives — see the presence test below.
    expect(result.details).toEqual([])
    expect(JSON.stringify(result)).not.toContain('[object Object]')
  })

  test('presence is preserved: an input array always yields an output array', () => {
    // A client may rely on `details` being present, so an emptied array stays
    // an empty array: collapsing it to `undefined` would remove the key.
    expect(sanitizeError(validationError('no details', [])).details).toEqual([])
    expect(sanitizeError(validationError('unrenderable', [{ a: 1 }])).details).toEqual([])
  })

  test('a missing input still yields a missing output', () => {
    const result = sanitizeError({ _tag: 'ValidationError', message: 'no key at all' })
    expect(result.details).toBeUndefined()
  })

  test('does not leak a raw driver message through the details channel', () => {
    // A driver string naming a physical table and column has no `field`/`error`
    // keys, so it is dropped.
    const result = sanitizeError(
      validationError('Validation failed', [
        { raw: 'null value in column "email" of relation "users" violates not-null constraint' },
      ])
    )

    expect(JSON.stringify(result)).not.toContain('relation')
    expect(JSON.stringify(result)).not.toContain('users')
  })
})

/**
 * A reference to a row that does not exist reaches the sanitizer from two
 * producers: the driver's foreign key (a driver error beneath) and the link
 * target check, which refuses a row the caller may not read BEFORE the write and
 * so carries no driver error at all. Both must get one answer, or the answer
 * tells a hidden row from a missing one.
 */
const foreignKeyViolation = (fieldName?: string, cause?: unknown) => ({
  _tag: 'ForeignKeyViolationError',
  message: 'referenced label does not exist',
  fieldName,
  cause,
})

describe('sanitizeError — foreign-key violation', () => {
  test('answers a check-raised violation with the constraint wording and the field', () => {
    expect(sanitizeError(foreignKeyViolation('label'))).toEqual({
      error: 'Validation Error',
      code: 'VALIDATION_ERROR',
      message: 'A submitted value references a resource that does not exist',
      field: 'label',
      errors: [
        { field: 'label', message: 'A submitted value references a resource that does not exist' },
      ],
    })
  })

  test('answers a driver-raised violation exactly as a check-raised one', () => {
    const driver = { name: 'SQLiteError', code: 'SQLITE_CONSTRAINT_FOREIGNKEY' }
    expect(sanitizeError(foreignKeyViolation('label', driver))).toEqual(
      sanitizeError(foreignKeyViolation('label'))
    )
  })

  test('names no field when none was attributed', () => {
    const result = sanitizeError(foreignKeyViolation())
    expect(result.code).toBe('VALIDATION_ERROR')
    expect(result).not.toHaveProperty('field')
  })
})

/**
 * A write the database aborts because it lost a lock conflict with another
 * transaction — the erasure of the account it writes for, among others. The
 * caller did nothing wrong and may try again, so the answer is a conflict,
 * never an alertable 500. The error reaches the sanitizer the way a record
 * write raises it: drizzle's query wrapper over the `bun:sql` error, whose
 * SQLSTATE sits on `errno`.
 */
const abortedWrite = (sqlState: string, driverCode = 'ERR_POSTGRES_SERVER_ERROR') =>
  Object.assign(new Error('Failed query: UPDATE "posts" SET "title" = $1 WHERE "id" = $2'), {
    query: 'UPDATE "posts" SET "title" = $1 WHERE "id" = $2',
    params: ['Bilan de la saison', 41],
    cause: Object.assign(new Error('could not complete the transaction'), {
      name: 'PostgresError',
      code: driverCode,
      errno: sqlState,
    }),
  })

describe('sanitizeError — a write that loses a lock conflict', () => {
  test.each([
    ['a deadlock', '40P01'],
    ['a serialization failure', '40001'],
  ])('answers %s with 409 Conflict, never a 500', (_conflict, sqlState) => {
    const result = sanitizeError(abortedWrite(sqlState))

    expect(result.code).toBe('CONFLICT')
    expect(getStatusCode(result.code)).toBe(409)
  })

  test('tells the caller nothing of the statement it lost', () => {
    const wire = JSON.stringify(sanitizeError(abortedWrite('40P01')))

    expect(wire).not.toContain('UPDATE')
    expect(wire).not.toContain('Bilan de la saison')
  })

  test('leaves a database that cannot be reached an alertable 500', () => {
    const result = sanitizeError(abortedWrite('08006'))

    expect(getStatusCode(result.code)).toBe(500)
  })
})

/** A recording stand-in for the sanitizer's two log levels. */
const recordingLog = () => {
  const calls: { level: 'error' | 'warn'; message: string; cause?: unknown }[] = []
  return {
    calls,
    log: {
      error: (message: string, cause?: unknown) => {
        calls.splice(calls.length, 0, { level: 'error', message, cause })
      },
      warn: (message: string) => {
        calls.splice(calls.length, 0, { level: 'warn', message })
      },
    },
  }
}

/** The SQLite chain a value refused by a column CHECK arrives in. */
const sqliteCheckFailure = () =>
  Object.assign(new Error('Failed to create record in tasks'), {
    name: 'DatabaseError',
    cause: Object.assign(new Error('Failed query: INSERT INTO "tasks" …'), {
      query: 'INSERT INTO "tasks" …',
      params: ['secret-value'],
      cause: Object.assign(new Error('CHECK constraint failed: check_priority_enum'), {
        name: 'SQLiteError',
        code: 'SQLITE_CONSTRAINT_CHECK',
        errno: 275,
      }),
    }),
  })

describe('sanitizeError — log level follows who was at fault', () => {
  test('a constraint rejection of the caller value is one warn line, without stack or values', () => {
    const { calls, log } = recordingLog()
    const result = sanitizeError(sqliteCheckFailure(), 'req-42', log)

    expect(getStatusCode(result.code)).toBe(400)
    expect(calls).toHaveLength(1)
    const [entry] = calls
    expect(entry?.level).toBe('warn')
    expect(entry?.message).toContain('requestId=req-42')
    expect(entry?.message).toContain('constraint:check')
    expect(entry?.cause).toBeUndefined()
    expect(entry?.message).not.toContain('secret-value')
    expect(entry?.message).not.toContain('INSERT')
  })

  test('a tagged validation answer is logged at warn level', () => {
    const { calls, log } = recordingLog()
    sanitizeError(validationError('Validation failed', []), 'req-7', log)

    expect(calls.map((call) => call.level)).toEqual(['warn'])
    expect(calls[0]?.message).toContain('tagged:ValidationError')
  })

  test('an unreachable database keeps the error-level log with its cause', () => {
    const { calls, log } = recordingLog()
    const failure = abortedWrite('08006')
    sanitizeError(failure, 'req-9', log)

    expect(calls).toHaveLength(1)
    expect(calls[0]?.level).toBe('error')
    expect(calls[0]?.cause).toBe(failure)
  })

  test('an unclassified application failure keeps the error-level log', () => {
    const { calls, log } = recordingLog()
    const result = sanitizeError(new Error('boom'), 'req-1', log)

    expect(result.code).toBe('INTERNAL_ERROR')
    expect(calls.map((call) => call.level)).toEqual(['error'])
  })
})

/**
 * The filter compilers' typed refusal: an operator no filter compiles is the
 * caller's mistake, answered 400 with the refusal's message and logged at warn
 * level — never a 500.
 */
describe('sanitizeError — an uncompilable filter operator', () => {
  const refusal = {
    _tag: 'UncompilableFilterOperatorError',
    operator: 'notEqual',
    message: 'filter operator "notEqual" cannot be compiled into SQL',
  }

  test('answers a 400 validation error naming the operator', () => {
    const result = sanitizeError(refusal)

    expect(result.code).toBe('VALIDATION_ERROR')
    expect(getStatusCode(result.code)).toBe(400)
    expect(result.message).toContain('"notEqual"')
  })

  test('logs the refusal at warn level, as a caller-side answer', () => {
    const { calls, log } = recordingLog()
    sanitizeError(refusal, 'req-11', log)

    expect(calls.map((call) => call.level)).toEqual(['warn'])
  })
})

describe('sanitizeError — a write a business rule refused', () => {
  const refusal = new BusinessRuleViolationError('invoices', [
    { rule: 'invoice-frozen', field: 'number', message: 'The number is frozen.' },
    { rule: 'invoice-kept', message: 'A paid invoice is kept.', index: 2, recordId: '103' },
  ])

  test('answers 400 with the first message, rule and field, and every violation in errors', () => {
    const result = sanitizeError(refusal)

    expect(getStatusCode(result.code)).toBe(400)
    expect(result).toEqual({
      error: 'Validation Error',
      code: 'VALIDATION_ERROR',
      message: 'The number is frozen.',
      field: 'number',
      rule: 'invoice-frozen',
      errors: [
        { rule: 'invoice-frozen', field: 'number', message: 'The number is frozen.' },
        { rule: 'invoice-kept', message: 'A paid invoice is kept.', index: 2, recordId: '103' },
      ],
    })
  })

  test('a blocked delete names no field', () => {
    const blocked = new BusinessRuleViolationError('invoices', [
      { rule: 'invoice-kept', message: 'A paid invoice is kept.' },
    ])
    const result = sanitizeError(blocked)

    expect(result.field).toBeUndefined()
    expect(result.rule).toBe('invoice-kept')
  })

  test('logs the refusal at warn level, as a caller-side answer', () => {
    const { calls, log } = recordingLog()
    sanitizeError(refusal, 'req-12', log)

    expect(calls.map((call) => call.level)).toEqual(['warn'])
  })
})

describe('sanitizeError — a write past the record-event depth limit', () => {
  test('answers 409 RECORD_EVENT_DEPTH_LIMIT with the refusal sentence as its message', () => {
    const sentence =
      "Stopped a record-event loop: this create in 'tickets' would start its record automations 5 automation writes deep, past the depth limit of 4."
    const answer = sanitizeError(new RecordEventDepthLimitError(sentence))
    expect(answer.code).toBe('RECORD_EVENT_DEPTH_LIMIT')
    expect(answer.message).toBe(sentence)
    expect(statusOf(answer)).toBe(409)
  })
})

describe('sanitizeError — a value breaking its column format', () => {
  test('answers 422 VALIDATION_ERROR with the first field and sentence, every violation in errors', () => {
    const result = sanitizeError(
      new FieldFormatViolationError([
        { field: 'source', message: "Invalid URL format for field 'source'", index: 1 },
        { field: 'contact', message: "Invalid email format for field 'contact'", index: 1 },
      ])
    )

    expect(statusOf(result)).toBe(422)
    expect(result).toEqual({
      error: 'Validation Error',
      code: 'VALIDATION_ERROR',
      message: "Invalid URL format for field 'source'",
      field: 'source',
      errors: [
        { field: 'source', message: "Invalid URL format for field 'source'", index: 1 },
        { field: 'contact', message: "Invalid email format for field 'contact'", index: 1 },
      ],
      status: 422,
    })
  })

  test('every other answer keeps the status of its code', () => {
    expect(statusOf(sanitizeError(new Error('boom')))).toBe(500)
  })
})

/** A database function's call failure as the use-case raises it: the driver's division by zero beneath. */
const bodyFailure = () => ({
  _tag: 'DatabaseFunctionFailedError',
  message: 'The database function "divide_by_zero" failed (SQLSTATE 22012)',
  cause: abortedWrite('22012'),
})

describe('sanitizeError — a database function whose body failed', () => {
  test('is the internal error, not the invalid-value answer its class 22 cause would give', () => {
    const { log } = recordingLog()
    expect(getStatusCode(sanitizeError(abortedWrite('22012'), 'req-8', log).code)).toBe(400)
    const result = sanitizeError(bodyFailure(), 'req-8', log)

    expect(result.code).toBe('INTERNAL_ERROR')
    expect(getStatusCode(result.code)).toBe(500)
    const wire = JSON.stringify(result)
    for (const word of ['divide_by_zero', 'SQLSTATE', 'UPDATE', 'argument']) {
      expect(wire).not.toContain(word)
    }
  })

  test('is logged at error level with its cause', () => {
    const { calls, log } = recordingLog()
    sanitizeError(bodyFailure(), 'req-9', log)

    expect(calls.map((call) => call.level)).toEqual(['error'])
  })
})

describe('sanitizeError — database function calls past the instance bound', () => {
  test('is a 503 carrying its own sentence', () => {
    const { log } = recordingLog()
    const result = sanitizeError(
      {
        _tag: 'DatabaseFunctionBusyError',
        message: 'The database functions are busy: retry in a moment.',
      },
      'req-10',
      log
    )

    expect(statusOf(result)).toBe(503)
    expect(result.message).toBe('The database functions are busy: retry in a moment.')
  })
})

/** PostgreSQL's own refusal of a statement past `statement_timeout` (SQLSTATE 57014). */
const timedOut = () =>
  Object.assign(new Error('canceling statement due to statement timeout'), {
    errno: '57014',
    code: 'ERR_POSTGRES_SERVER_ERROR',
  })

describe('sanitizeError — a statement stopped for time', () => {
  test('answers the deadline: 504 GATEWAY_TIMEOUT, none of the database words', () => {
    const { log } = recordingLog()
    const result = sanitizeError(new Error('wrapped', { cause: timedOut() }), 'req-57', log)

    expect(result.code).toBe('GATEWAY_TIMEOUT')
    expect(statusOf(result)).toBe(504)
    expect(JSON.stringify(result)).not.toContain('canceling')
  })

  test('is one warn line naming why, never an error report', () => {
    const { calls, log } = recordingLog()
    sanitizeError(timedOut(), 'req-58', log)

    expect(calls.map((call) => call.level)).toEqual(['warn'])
    expect(calls[0]?.message).toContain('statement-stopped')
  })
})

/** A statement SQLite refused for its depth, under the engine's wrapper. */
const tooDeep = () =>
  new Error('Database query failed', {
    cause: Object.assign(new Error('Expression tree is too large (maximum depth 1000)'), {
      name: 'SQLiteError',
      code: 'SQLITE_ERROR',
      errno: 1,
      query: 'select * from "products" where ((("stage" = ?)))',
    }),
  })

describe('sanitizeError — a request refused for its size', () => {
  test('answers 400 VALIDATION_ERROR naming none of the statement, on either engine', () => {
    const postgres = Object.assign(new Error('stack depth limit exceeded'), {
      name: 'PostgresError',
      errno: '54001',
    })
    for (const error of [
      tooDeep(),
      postgres,
      new RangeError('Maximum call stack size exceeded.'),
    ]) {
      const result = sanitizeError(error, 'req-9', recordingLog().log)
      expect(result.code).toBe('VALIDATION_ERROR')
      expect(statusOf(result)).toBe(400)
      expect(JSON.stringify(result)).not.toContain('products')
      expect(JSON.stringify(result)).not.toContain('depth')
    }
  })

  test('logs it at warn level, as a caller-side answer', () => {
    const { calls, log } = recordingLog()
    sanitizeError(tooDeep(), 'req-10', log)

    expect(calls.map((call) => call.level)).toEqual(['warn'])
    expect(calls[0]?.message).toContain('statement-too-large')
  })
})
