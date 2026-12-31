/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { DrizzleQueryError, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { Effect } from 'effect'
import { DatabaseError } from '@/domain/errors/database-error'
import { wrapWriteStatementError } from '@/infrastructure/database/table-queries/statement/error-handling'
import { elidedLabel, formatErrorChain, resolveCauseChain, toError } from './error-chain'

/**
 * Build an `n`-deep cause chain: `level-0` is the ROOT cause (oldest),
 * `level-(n-1)` is the outermost wrapper (newest).
 */
const chainOfDepth = (depth: number): Error =>
  Array.from({ length: depth - 1 }).reduce<Error>(
    (cause, _, index) => new Error(`level-${index + 1}`, { cause }),
    new Error('level-0')
  )

describe('toError', () => {
  test('When the value is already an Error Then the SAME object is returned', () => {
    const err = new Error('boom')

    expect(toError(err)).toBe(err)
  })

  test('When the value is a string Then it becomes the message', () => {
    expect(toError('ECONNREFUSED').message).toBe('ECONNREFUSED')
  })

  test('When the value resists string coercion Then a placeholder is returned', () => {
    // `String(Object.create(null))` THROWS. Telemetry must never lose a report
    // to a coercion failure.
    expect(() => String(Object.create(null) as unknown)).toThrow()
    expect(toError(Object.create(null) as unknown).message).toBe('[uncoercible cause]')
  })
})

/** The resolved chain's messages, newest-first. */
const messages = (error: unknown): ReadonlyArray<string> =>
  resolveCauseChain(error).links.map((e) => e.message)

describe('resolveCauseChain', () => {
  test('When there is no cause Then the chain is the error alone', () => {
    expect(messages(new Error('boom'))).toEqual(['boom'])
    expect(resolveCauseChain(new Error('boom')).elided).toBe(0)
  })

  test('When there are causes Then the chain is NEWEST-first', () => {
    expect(messages(chainOfDepth(3))).toEqual(['level-2', 'level-1', 'level-0'])
  })

  test('When two errors cause each other Then the walk terminates', () => {
    const a = new Error('a')
    const b = new Error('b', { cause: a })
    ;(a as { cause?: unknown }).cause = b

    expect(messages(b)).toEqual(['b', 'a'])
  })

  test('When an error causes itself Then the walk terminates', () => {
    const self = new Error('self')
    ;(self as { cause?: unknown }).cause = self

    expect(messages(self)).toEqual(['self'])
  })

  test('When the cause is explicitly null Then it is not coerced into a link', () => {
    expect(resolveCauseChain(new Error('wrapper', { cause: null })).links).toHaveLength(1)
  })

  describe('truncation retains BOTH ends', () => {
    test('When the chain is exactly at the cap Then nothing is elided', () => {
      const resolved = resolveCauseChain(chainOfDepth(5))

      expect(resolved.elided).toBe(0)
      expect(resolved.links.map((e) => e.message)).toEqual([
        'level-4',
        'level-3',
        'level-2',
        'level-1',
        'level-0',
      ])
    })

    test('When the chain is 7 deep Then the outermost run AND the root survive', () => {
      const resolved = resolveCauseChain(chainOfDepth(7))

      // 4 outermost + the root = 5; the 2 middle links are what give.
      expect(resolved.links.map((e) => e.message)).toEqual([
        'level-6',
        'level-5',
        'level-4',
        'level-3',
        'level-0',
      ])
      expect(resolved.elided).toBe(2)
    })

    test('When the chain is very deep Then the root is STILL retained', () => {
      // A plain prefix would drop `level-0`, the root cause and the one link
      // the policy exists to keep.
      const resolved = resolveCauseChain(chainOfDepth(30))

      expect(resolved.links.at(-1)?.message).toBe('level-0')
      expect(resolved.links.at(0)?.message).toBe('level-29')
      expect(resolved.links).toHaveLength(5)
      expect(resolved.elided).toBe(25)
    })

    test('When the chain exceeds the hard walk cap Then it still terminates and reports elision', () => {
      const resolved = resolveCauseChain(chainOfDepth(120))

      // The walk stops at HARD_WALK_CAP (50), so the deepest link REACHED
      // stands in for the root and the elision count reflects the cut.
      expect(resolved.links).toHaveLength(5)
      expect(resolved.links.at(0)?.message).toBe('level-119')
      expect(resolved.elided).toBe(45)
    })
  })
})

describe('elidedLabel', () => {
  test('When one link is dropped Then the label is singular', () => {
    expect(elidedLabel(1)).toBe('1 intermediate link elided')
  })

  test('When several links are dropped Then the label is plural', () => {
    expect(elidedLabel(3)).toBe('3 intermediate links elided')
  })
})

/**
 * The stderr/journald path, in its OWN suite.
 *
 * A plain `process.stderr.write(cause.stack)` stops at the wrapper, so the
 * originating error would reach neither the terminal nor journald. The error
 * backend is best-effort and can be down or unconfigured; stdout is the
 * operator's last-resort record, so it gets an explicit guard rather than
 * riding on the envelope tests.
 */
describe('formatErrorChain — the stderr/journald last-resort record', () => {
  test('When a wrapper hides the real failure Then the INNER message still reaches stderr', () => {
    const root = new Error('SQLITE_CONSTRAINT: NOT NULL constraint failed: projects.owner_id')
    const wrapper = new Error('Failed to create record in projects', { cause: root })
    wrapper.name = 'DatabaseError'

    const rendered = formatErrorChain(wrapper)

    // The root cause is what an operator needs from this record.
    expect(rendered).toContain('SQLITE_CONSTRAINT: NOT NULL constraint failed: projects.owner_id')
    expect(rendered).toContain('Failed to create record in projects')
    expect(rendered).toContain('Caused by:')
  })

  test('When rendering a chain Then the wrapper precedes its cause', () => {
    const rendered = formatErrorChain(new Error('outer', { cause: new Error('inner') }))

    expect(rendered.indexOf('outer')).toBeLessThan(rendered.indexOf('inner'))
    // Exactly one `Caused by:` for a two-link chain.
    expect(rendered.match(/Caused by:/g)).toHaveLength(1)
  })

  test('When there is no cause Then the output is just the stack, as before', () => {
    const err = new Error('boom')
    const { stack } = err

    expect(stack).toBeDefined()
    expect(formatErrorChain(err)).toBe(stack ?? '')
    expect(formatErrorChain(err)).not.toContain('Caused by:')
  })

  test('When the chain is deep Then every intermediate link is rendered', () => {
    const rendered = formatErrorChain(chainOfDepth(4))

    expect(rendered).toContain('level-3')
    expect(rendered).toContain('level-2')
    expect(rendered).toContain('level-1')
    expect(rendered).toContain('level-0')
    expect(rendered.match(/Caused by:/g)).toHaveLength(3)
  })

  test('When the cause is a non-Error Then it is rendered without throwing', () => {
    const rendered = formatErrorChain(new Error('wrapper', { cause: 'ECONNREFUSED' }))

    expect(rendered).toContain('ECONNREFUSED')
  })

  test('When the chain is cyclic Then rendering terminates', () => {
    const a = new Error('a')
    const b = new Error('b', { cause: a })
    ;(a as { cause?: unknown }).cause = b

    expect(formatErrorChain(b).match(/Caused by:/g)).toHaveLength(1)
  })

  describe('elision is VISIBLE, never silent', () => {
    test('When the real-world 2-deep shape is rendered Then it is byte-identical to an uncompressed chain', () => {
      // The `DatabaseError` shape — by far the common case. Truncation
      // must not perturb it in any way.
      const root = new Error('root')
      const wrapper = new Error('wrapper', { cause: root })

      expect(formatErrorChain(wrapper)).toBe(`${wrapper.stack}\nCaused by: ${root.stack}`)
      expect(formatErrorChain(wrapper)).not.toContain('elided')
    })

    test('When the chain fits the cap Then no elision marker appears', () => {
      expect(formatErrorChain(chainOfDepth(5))).not.toContain('elided')
    })

    test('When the chain is 7 deep Then the gap is marked and both ends are rendered', () => {
      const rendered = formatErrorChain(chainOfDepth(7))

      expect(rendered).toContain('… 2 intermediate links elided …')
      expect(rendered).toContain('level-6') // outermost
      expect(rendered).toContain('level-0') // root
      expect(rendered).not.toContain('level-1') // elided middle
      expect(rendered).not.toContain('level-2')
    })

    test('When the chain is compressed Then the marker sits immediately BEFORE the root', () => {
      const lines = formatErrorChain(chainOfDepth(7))
        .split('\n')
        .filter((l) => !l.trim().startsWith('at '))

      const markerIndex = lines.findIndex((l) => l.includes('elided'))
      expect(markerIndex).toBeGreaterThan(-1)
      // The line right after the marker is the retained root.
      expect(lines[markerIndex + 1]).toContain('level-0')
      // And it is the LAST rendered link.
      expect(lines.at(-1)).toContain('level-0')
    })
  })
})

/** Every link's message and stack, as the sinks read them. */
const rendered = (error: unknown): string =>
  resolveCauseChain(error)
    .links.map((link) => `${link.message}\n${link.stack ?? ''}`)
    .join('\n')

/**
 * A failed write's bound values must never reach a sink. Every sink reads a
 * link's text through `resolveCauseChain`, so that is where they are proved
 * gone — on the driver's REAL error shapes, not on hand-written strings.
 */
describe('bound query values never leave through the chain', () => {
  const SECRET = '$argon2id$v=19$m=65536$c2VjcmV0'

  /**
   * A real drizzle-over-bun:sqlite write refused by a UNIQUE constraint.
   *
   * `paramsInErrors` asks drizzle for the bound-value dump it leaves out by
   * default: the redaction must hold on the real dump shape even if a client
   * ever enables it.
   */
  const failedSqliteWrite = (options: { readonly paramsInErrors?: boolean } = {}): unknown => {
    const db = drizzle({ client: new Database(':memory:'), ...options })
    db.run(sql`create table users (id integer primary key, password_hash text unique)`)
    db.run(sql`insert into users (password_hash) values (${SECRET})`)
    try {
      db.run(sql`insert into users (password_hash) values (${SECRET})`)
    } catch (error) {
      return error
    }
    throw new Error('the duplicate write was expected to fail')
  }

  /** The PostgreSQL path: drizzle wraps `bun:sql`'s `PostgresError` the same way. */
  const failedPostgresWrite = (): DrizzleQueryError => {
    const driver = new Error('duplicate key value violates unique constraint "users_email_key"')
    driver.name = 'PostgresError'
    return new DrizzleQueryError(
      'insert into "users" ("email", "password_hash") values ($1, $2)',
      ['someone@example.com', SECRET],
      driver
    )
  }

  test('the SQLite shape: the dump is real, and it is redacted from every link', () => {
    const raw = failedSqliteWrite({ paramsInErrors: true })
    expect(raw).toBeInstanceOf(DrizzleQueryError)
    expect((raw as Error).message).toContain(SECRET)

    const wrapped = wrapWriteStatementError('Failed to insert a record')(raw)
    expect(rendered(wrapped)).not.toContain(SECRET)
    expect(formatErrorChain(wrapped)).not.toContain(SECRET)
    // The statement and the driver's own words survive: they are the diagnosis.
    expect(formatErrorChain(wrapped)).toContain('Failed query: insert into users')
    expect(formatErrorChain(wrapped)).toContain('UNIQUE constraint failed: users.password_hash')
  })

  test('the default client puts no bound values on the error at all', () => {
    const raw = failedSqliteWrite()
    expect(raw).toBeInstanceOf(DrizzleQueryError)
    expect((raw as DrizzleQueryError).params).toBeUndefined()
    expect((raw as Error).message).not.toContain(SECRET)
    expect((raw as Error).message).not.toContain('params:')
  })

  test('the PostgreSQL shape: neither bound value survives, the statement does', () => {
    const wrapped = new DatabaseError('Failed to create record in users', failedPostgresWrite())
    const text = formatErrorChain(wrapped)
    expect(text).not.toContain(SECRET)
    expect(text).not.toContain('someone@example.com')
    expect(text).toContain('values ($1, $2)')
    expect(text).toContain('users_email_key')
  })

  test('a nested chain, and a wrapper that copied the dump into its own message', () => {
    const inner = failedPostgresWrite()
    const middle = new DatabaseError(`Seed failed: ${inner.message}`, inner)
    const outer = new Error('Boot failed', { cause: middle })
    expect(rendered(outer)).not.toContain(SECRET)
    expect(rendered(outer)).not.toContain('someone@example.com')
    expect(resolveCauseChain(outer).links).toHaveLength(4)
  })

  test('an Effect failure, rejected by runPromise, is redacted the same way', async () => {
    const failure = new DatabaseError('Failed to update a record', failedPostgresWrite())
    const rejection = await Effect.runPromise(Effect.fail(failure)).catch((error: unknown) => error)
    expect(formatErrorChain(rejection)).not.toContain(SECRET)
    expect(formatErrorChain(rejection)).toContain('Failed to update a record')
  })

  test('the original errors are never mutated', () => {
    const raw = failedPostgresWrite()
    formatErrorChain(new DatabaseError('wrap', raw))
    expect(raw.message).toContain(SECRET)
    expect(raw.params).toEqual(['someone@example.com', SECRET])
  })
})
