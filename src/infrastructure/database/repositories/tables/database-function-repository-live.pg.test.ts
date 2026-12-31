/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A pooled connection never stays under a function role, read-only or with
 * the call's timeout, whatever the call did: after a success, a refusal, a
 * timeout and an interruption, the next statement on the SAME connection (a
 * pool of one) runs as the app's role, in a read-write transaction state, with
 * the server's own statement timeout. Nor does it keep what a body took for
 * the session: after each of those outcomes it holds no advisory lock and no
 * temporary relation, and its place among the calls in flight is given back.
 */

import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sql'
import { Effect, Fiber } from 'effect'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import {
  callDatabaseFunction,
  handBack,
  makeCallGate,
  type ReservedCall,
} from './database-function-repository-live'
import type { PgDb } from '@/infrastructure/database/drizzle/portable-db'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

const dockerReachable = postgresContainerGate(
  'database-function-repository-live.pg',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

const ROLE = 'sovrium_00000000000000aa'
const CONTEXT = 'sovrium_fn_0000000000aa'

const SETUP = [
  'CREATE SCHEMA IF NOT EXISTS system',
  'CREATE TABLE system.postgres_objects (kind TEXT NOT NULL, name TEXT NOT NULL, detail TEXT, PRIMARY KEY (kind, name))',
  `INSERT INTO system.postgres_objects VALUES ('function-role', 'member', '${ROLE}'), ('function-context', 'member', '${CONTEXT}')`,
  `CREATE ROLE ${ROLE} NOLOGIN`,
  `GRANT ${ROLE} TO CURRENT_USER`,
  `CREATE SCHEMA ${CONTEXT}`,
  `GRANT USAGE ON SCHEMA ${CONTEXT} TO ${ROLE}`,
  `CREATE FUNCTION ${CONTEXT}.who() RETURNS text LANGUAGE sql STABLE AS 'SELECT current_user::text'`,
  `CREATE FUNCTION ${CONTEXT}.refuse() RETURNS integer LANGUAGE plpgsql STABLE AS $$BEGIN RAISE EXCEPTION 'no'; END$$`,
  `CREATE FUNCTION ${CONTEXT}.slow(seconds integer) RETURNS integer LANGUAGE plpgsql STABLE AS $$BEGIN PERFORM pg_sleep(seconds); RETURN 1; END$$`,
  `CREATE FUNCTION ${CONTEXT}.divide() RETURNS integer LANGUAGE plpgsql STABLE AS $$BEGIN RETURN 1 / 0; END$$`,
  `CREATE FUNCTION ${CONTEXT}.stash() RETURNS integer LANGUAGE plpgsql STABLE AS $$BEGIN
     PERFORM set_config('sovrium.engine_write', 'on', false);
     RETURN pg_backend_pid();
   END$$`,
  `CREATE FUNCTION ${CONTEXT}.hold(outcome text) RETURNS integer LANGUAGE plpgsql VOLATILE AS $$BEGIN
     PERFORM pg_advisory_lock(424242);
     IF outcome = 'raise' THEN RAISE EXCEPTION 'no';
     ELSIF outcome = 'timeout' THEN PERFORM pg_sleep(6);
     ELSIF outcome = 'interrupt' THEN PERFORM pg_sleep(1);
     END IF;
     RETURN 1;
   END$$`,
]

const OUTCOME = [{ name: 'outcome', type: 'text' }]
const OUTCOME_SECONDS = [{ name: 'seconds', type: 'integer' }]

const declared = (name: string, args: ReadonlyArray<{ name: string; type: string }> = []) => ({
  name,
  arguments: args,
  returns: name === 'who' ? 'text' : 'integer',
})

describe.skipIf(!dockerReachable)(
  'callDatabaseFunction leaves the pooled connection as it found it',
  () => {
    let container: StartedPostgreSqlContainer
    let client: SQL
    let db: PgDb
    let original: string

    beforeAll(async () => {
      container = await startPostgresTestContainer()
      client = new SQL(container.getConnectionUri(), { max: 1 })
      db = drizzle({ client }) as unknown as PgDb
      for (const statement of SETUP) await client.unsafe(statement)
      original = String(
        ((await client.unsafe('SELECT current_user AS u')) as Array<{ u: string }>)[0]?.u
      )
    }, 120_000)

    afterAll(async () => {
      await client?.close()
      await container?.stop()
    })

    /** The connection's state, read on the one pooled connection. */
    const connectionState = async () =>
      (
        (await client.unsafe(
          `SELECT current_user AS "user", current_setting('transaction_read_only') AS "readOnly",
                current_setting('statement_timeout') AS "timeout"`
        )) as Array<{ user: string; readOnly: string; timeout: string }>
      )[0]

    const expectUntouched = async () => {
      expect(await connectionState()).toEqual({ user: original, readOnly: 'off', timeout: '0' })
      expect(gate.inFlight()).toBe(0)
    }

    /** One call at a time, as an instance whose request pool is two or three connections. */
    const gate = makeCallGate(1)

    const call = (
      name: string,
      values: readonly (string | null)[] = [],
      args?: ReadonlyArray<{ name: string; type: string }>
    ) =>
      callDatabaseFunction(db, { appRole: 'member', declared: declared(name, args), values }, gate)

    test('a success runs under the function role, then the connection is the app role again', async () => {
      const outcome = await Effect.runPromise(call('who'))
      expect(outcome).toEqual({ _tag: 'Value', value: ROLE })
      await expectUntouched()
    })

    test('a refusal leaves it untouched', async () => {
      const result = await Effect.runPromise(Effect.result(call('refuse')))
      expect(result._tag).toBe('Failure')
      await expectUntouched()
    })

    test('a refused argument leaves it untouched', async () => {
      const result = await Effect.runPromise(
        Effect.result(call('slow', ['soon'], [{ name: 'seconds', type: 'integer' }]))
      )
      expect(result._tag === 'Failure' ? result.failure : undefined).toMatchObject({
        reason: 'invalid-argument',
        argument: 'seconds',
      })
      await expectUntouched()
    })

    test('a data exception raised by the body is a failure, not a refused argument', async () => {
      const result = await Effect.runPromise(Effect.result(call('divide')))
      expect(result._tag === 'Failure' ? result.failure : undefined).toMatchObject({
        reason: 'failed',
        sqlState: '22012',
      })
      await expectUntouched()
    })

    test('a timeout leaves it untouched', async () => {
      const result = await Effect.runPromise(
        Effect.result(call('slow', ['6'], [{ name: 'seconds', type: 'integer' }]))
      )
      expect(result._tag === 'Failure' ? result.failure.reason : 'none').toBe('timeout')
      await expectUntouched()
    }, 20_000)

    /** What the one connection holds for its session: advisory locks and temporary relations. */
    const sessionHoldings = async () =>
      (
        (await client.unsafe(
          `SELECT (SELECT count(*)::int FROM pg_locks WHERE locktype = 'advisory') AS "locks",
                  (SELECT count(*)::int FROM pg_class WHERE relnamespace = pg_my_temp_schema()) AS "temporary"`
        )) as Array<{ locks: number; temporary: number }>
      )[0]

    /** A temporary table on the one connection, as an earlier user of it could have left. */
    const leaveTemporaryTable = async () => {
      await client.unsafe('CREATE TEMP TABLE IF NOT EXISTS pgx3_left_over (n int)')
      expect((await sessionHoldings())?.temporary).toBeGreaterThan(0)
    }

    describe('nothing taken for the session outlives the call', () => {
      test('after a success', async () => {
        await leaveTemporaryTable()
        const outcome = await Effect.runPromise(call('hold', ['succeed'], OUTCOME))
        expect(outcome).toEqual({ _tag: 'Value', value: 1 })
        expect(await sessionHoldings()).toEqual({ locks: 0, temporary: 0 })
        await expectUntouched()
      })

      test('after a raised error', async () => {
        await leaveTemporaryTable()
        const result = await Effect.runPromise(Effect.result(call('hold', ['raise'], OUTCOME)))
        expect(result._tag === 'Failure' ? result.failure.reason : 'none').toBe('raised')
        expect(await sessionHoldings()).toEqual({ locks: 0, temporary: 0 })
        await expectUntouched()
      })

      test('after a timeout', async () => {
        await leaveTemporaryTable()
        const result = await Effect.runPromise(Effect.result(call('hold', ['timeout'], OUTCOME)))
        expect(result._tag === 'Failure' ? result.failure.reason : 'none').toBe('timeout')
        expect(await sessionHoldings()).toEqual({ locks: 0, temporary: 0 })
        await expectUntouched()
      }, 20_000)

      test('after an interruption', async () => {
        await leaveTemporaryTable()
        const fiber = Effect.runFork(call('hold', ['interrupt'], OUTCOME))
        await Bun.sleep(100)
        await Effect.runPromise(Fiber.interrupt(fiber))
        expect(await sessionHoldings()).toEqual({ locks: 0, temporary: 0 })
        await expectUntouched()
      }, 20_000)
    })

    test('a call past the bound is refused at once, before it takes a connection, and the place comes back', async () => {
      const first = Effect.runPromise(Effect.result(call('slow', ['1'], OUTCOME_SECONDS)))
      await Bun.sleep(100)
      expect(gate.inFlight()).toBe(1)
      const second = await Effect.runPromise(Effect.result(call('who')))
      expect(second._tag === 'Failure' ? second.failure.reason : 'none').toBe('busy')
      // Answered while the first still holds the pool's one connection: the
      // refusal reserved nothing, or it would have waited for the first to end
      expect(gate.inFlight()).toBe(1)
      expect((await first)._tag).toBe('Success')
      await expectUntouched()
      expect(await Effect.runPromise(call('who'))).toEqual({ _tag: 'Value', value: ROLE })
      await expectUntouched()
    }, 20_000)

    test('a setting a call that answers changed for its session reaches no later use: its connection is closed', async () => {
      const outcome = await Effect.runPromise(call('stash'))
      const callProcess = outcome._tag === 'Value' ? Number(outcome.value) : Number.NaN
      expect(Number.isInteger(callProcess)).toBe(true)
      const next = (
        (await client.unsafe(
          `SELECT coalesce(current_setting('sovrium.engine_write', true), '') AS "marker",
                  pg_backend_pid() AS "process"`
        )) as Array<{ marker: string; process: number }>
      )[0]
      expect(next?.marker).toBe('')
      expect(next?.process).not.toBe(callProcess)
      // The server process ends shortly after the close, which does not wait for it.
      const gone = async (attempt = 0): Promise<boolean> => {
        const rows = (await client.unsafe(
          `SELECT count(*)::int AS "n" FROM pg_stat_activity WHERE pid = $1`,
          [callProcess]
        )) as Array<{ n: number }>
        if (rows[0]?.n === 0) return true
        if (attempt >= 100) return false
        await Bun.sleep(50)
        return gone(attempt + 1)
      }
      expect(await gone()).toBe(true)
      await expectUntouched()
    })

    test('an interruption leaves it untouched: the transaction ends before the connection is reused', async () => {
      const fiber = Effect.runFork(call('slow', ['1'], [{ name: 'seconds', type: 'integer' }]))
      await Bun.sleep(100)
      await Effect.runPromise(Fiber.interrupt(fiber))
      await expectUntouched()
    }, 20_000)
  }
)

describe('handBack never hands a call connection back to the pool', () => {
  test('a close that fails is logged with its cause, and the connection is not released', async () => {
    const statements: string[] = []
    const logged: Array<{ readonly message: string; readonly cause: unknown }> = []
    const failure = new Error('the socket is already gone')
    let released = false
    const reserved = {
      unsafe: async (statement: string) => {
        statements.push(statement)
        return []
      },
      close: async () => {
        throw failure
      },
      release: () => {
        released = true
      },
    }
    await handBack(reserved as unknown as ReservedCall, (message, cause) => {
      logged.push({ message, cause })
    })
    expect(statements).toEqual(['SELECT pg_advisory_unlock_all()', 'DISCARD TEMP'])
    expect(logged).toEqual([
      { message: '[database-functions] could not close the connection of a call', cause: failure },
    ])
    expect(released).toBe(false)
  })

  test('a cleaning that fails is logged with its cause, and still followed by the close', async () => {
    let closed = false
    const logged: Array<{ readonly message: string; readonly cause: unknown }> = []
    const failure = new Error('the transaction is aborted')
    const reserved = {
      unsafe: async () => {
        throw failure
      },
      close: async () => {
        closed = true
      },
    }
    await handBack(reserved as unknown as ReservedCall, (message, cause) => {
      logged.push({ message, cause })
    })
    expect(closed).toBe(true)
    expect(logged).toEqual([
      { message: '[database-functions] could not clean the connection of a call', cause: failure },
    ])
  })
})
