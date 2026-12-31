/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * No run keeps the values of a person whose account was erased, whenever the
 * erasure was: at the erasure itself, and by the run sweep afterwards. Each case
 * runs on a migrated SQLite database, and on a real PostgreSQL one with
 * `RUN_PG_MIGRATION_TESTS=1`.
 */

import { join } from 'node:path'
import { SQL } from 'bun'
import { Database as SqliteDatabase } from 'bun:sqlite'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { drizzle as drizzlePg } from 'drizzle-orm/bun-sql'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { Effect, Layer } from 'effect'
import { SignatureEvidenceRepository } from '@/application/ports/repositories/signatures/signature-evidence-repository'
import {
  ACCOUNT_REF,
  INDEXED_REF,
  INDEXED_UP_TO_REF,
  MAX_PEOPLE_NAMED,
  type RunPeopleApp,
} from '@/domain/models/app/automations/run-named-people-service'
import { Database, dialectOf, type DatabaseService } from '@/infrastructure/database/drizzle/layer'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import { makeSerializedSqliteClient } from '@/infrastructure/database/drizzle/sqlite-serialized-client'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { emptyRunsOfErased } from './account-purge-run-people'
import { ERASED_WAIT_ERROR } from './account-purge-run-scrub'
import { holdErasuresOverRuns } from './automation-run-erasure-sweep'
import { indexPeopleBeforeErasure, indexPeopleOfRuns } from './automation-run-people-index'
import { SignatureEvidenceRepositoryLive } from './repositories/signatures/signature-evidence-repository-live'
import { appendChainEventOn } from './signature-evidence-queries'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

const app = {
  tables: [
    { id: 1, name: 'visits', fields: [{ id: 1, name: 'host', type: 'user' }] },
    { id: 2, name: 'leads', fields: [{ id: 1, name: 'host', type: 'single-line-text' }] },
  ],
  automations: [
    { name: 'note', triggers: [{ type: 'record', table: 'visits', events: ['create'] }] },
    { name: 'lead', triggers: [{ type: 'record', table: 'leads', events: ['create'] }] },
    // An entry no decoded app holds: reading a run of it fails.
    { name: 'odd' },
  ],
} as unknown as RunPeopleApp

const MIA = 'mia@desk.example'
const T0 = Date.UTC(2026, 10, 2, 9)

interface SeededRun {
  readonly id: string
  readonly data?: unknown
  readonly status?: string
  readonly at?: number
  readonly error?: string
  readonly output?: unknown
  readonly logs?: unknown
  readonly relay?: string
  /** The automation it is a run of, `note` when none is said. */
  readonly automation?: string
  /** The organisation it was started in, none when none is said. */
  readonly organization?: string
}

/** A stored JSON text read back. */
const parsed = (text: unknown) => (typeof text === 'string' ? JSON.parse(text) : null)

/** What a test writes and reads the history through, whichever engine it runs on. */
const historyOn = (database: DatabaseService) => {
  const { client, dialect } = database
  const run = (query: ReturnType<typeof sql>) => executeRawOn(dialect.kind, client, query)
  const table = dialect.sql.systemTableRef
  const instant = (ms: number) => (dialect.kind === 'sqlite' ? ms : new Date(ms).toISOString())
  const json = (value: unknown) => (value === undefined ? sql`NULL` : dialect.sql.bindJsonb(value))
  return {
    run,
    table,
    json,
    instant,
    clear: async () => {
      for (const name of [
        'automation_approval_requests',
        'automation_run_refs',
        'automation_run_writes',
        'automation_run_steps',
        'automation_runs',
        'audit_log',
        '_admin_search_index',
      ])
        await run(sql`DELETE FROM ${table(name)}`)
      await run(sql`DELETE FROM ${dialect.sql.authTableRef('user')}`)
    },
    account: (id: string) =>
      run(
        sql`INSERT INTO ${dialect.sql.authTableRef('user')} (id, name, email, created_at, updated_at)
            VALUES (${id}, ${id}, ${`${id}@desk.example`}, ${instant(T0)}, ${instant(T0)})`
      ),
    erasure: (id: string, address?: string, at = T0 + 1000) =>
      run(
        sql`INSERT INTO ${table('audit_log')} (id, created_at, action, actor_type, actor_role, resource_type, resource_id, severity, result, metadata)
            VALUES (${`erased-${id}`}, ${instant(at)}, 'account.deletion.purged', 'system', 'system', 'user', ${id}, 'critical', 'success',
              ${json({ erasedUserId: id, ...(address === undefined ? {} : { erasedEmail: address }) })})`
      ),
    seed: async (seeded: SeededRun) => {
      await run(
        sql`INSERT INTO ${table('automation_runs')} (id, automation_id, status, trigger_data, error, relay, created_at, organization_id)
            VALUES (${seeded.id}, ${seeded.automation ?? 'note'}, ${seeded.status ?? 'completed'}, ${json(seeded.data)}, ${seeded.error ?? null},
              ${seeded.relay === undefined ? sql`NULL` : json({ run: seeded.relay, through: 1 })}, ${instant(seeded.at ?? T0)}, ${seeded.organization ?? null})`
      )
      await run(
        sql`INSERT INTO ${table('automation_run_steps')} (id, run_id, action_name, step_index, status, output, logs)
            VALUES (${`${seeded.id}-0`}, ${seeded.id}, 'note', 0, 'completed', ${json(seeded.output)}, ${json(seeded.logs)})`
      )
    },
    /** Many runs with no step, in one statement: a history longer than a batch. */
    seedMany: (runs: readonly SeededRun[]) =>
      run(
        sql`INSERT INTO ${table('automation_runs')} (id, automation_id, status, trigger_data, created_at)
            VALUES ${sql.join(
              runs.map(
                (seeded) =>
                  sql`(${seeded.id}, 'note', 'completed', ${json(seeded.data)}, ${instant(seeded.at ?? T0)})`
              ),
              sql`, `
            )}`
      ),
    read: async (id: string) => {
      const [row] = await run(
        sql`SELECT CAST(trigger_data AS TEXT) AS data, status, error, values_erased_at FROM ${table('automation_runs')} WHERE id = ${id}`
      )
      const [step] = await run(
        sql`SELECT CAST(output AS TEXT) AS output, CAST(logs AS TEXT) AS logs FROM ${table('automation_run_steps')} WHERE run_id = ${id}`
      )
      return {
        data: parsed(row?.['data']),
        status: row?.['status'],
        error: row?.['error'],
        erased: row?.['values_erased_at'] !== null,
        erasedAt: String(row?.['values_erased_at']),
        output: parsed(step?.['output']),
        logs: parsed(step?.['logs']),
      }
    },
    marks: async (name: string) =>
      (
        await run(
          sql`SELECT run_id FROM ${table('automation_run_refs')} WHERE table_name = ${name} ORDER BY run_id`
        )
      ).map((row) => String(row['run_id'])),
  }
}

/**
 * `database` whose reads of `name` fail after the first `answered`, as those of a table that cannot
 * be read, `asFailing` called first.
 */
const unreadable = (
  database: DatabaseService,
  name: string,
  answered = 0,
  asFailing: () => void = () => undefined
): DatabaseService => {
  const method = database.dialect.kind === 'sqlite' ? 'all' : 'execute'
  let reads = 0
  return {
    ...database,
    client: new Proxy(database.client, {
      get: (target, property) => {
        const held = Reflect.get(target, property) as unknown
        if (typeof held !== 'function') return held
        const call = held as (...args: readonly unknown[]) => unknown
        if (property !== method) return call.bind(target)
        return (query: { readonly queryChunks: readonly unknown[] }) => {
          const text = Bun.inspect(query.queryChunks, { depth: 8 })
          if (text.includes(name)) {
            reads += 1
            if (reads > answered) {
              asFailing()
              throw new Error(`cannot read ${name}`)
            }
          }
          return call.call(target, query)
        }
      },
    }) as PortableDb,
  }
}

/** `database` stopping as its `last`th transaction opens. */
const stoppingAt = (database: DatabaseService, last: number): DatabaseService => {
  let transactions = 0
  return {
    ...database,
    client: new Proxy(database.client, {
      get: (target, property) => {
        const held = Reflect.get(target, property) as unknown
        if (typeof held !== 'function') return held
        const call = held as (...args: readonly unknown[]) => unknown
        return (...args: readonly unknown[]) => {
          if (property === 'transaction') {
            transactions += 1
            if (transactions === last) throw new Error('stopped')
          }
          return call.apply(target, [...args])
        }
      },
    }) as PortableDb,
  }
}

const started = (id: string, extra: object = {}) => ({
  requester: { id, role: 'member', email: `${id}@desk.example` },
  ...extra,
})

/** The trigger data of a refusal. */
const declined = (requestId: string, signer: string) => ({
  signature: { requestId, event: 'declined', status: 'declined', signer, reason: 'No.' },
})

/** The trigger data of a run about a record, whose field `host` holds `host`. */
const recordOf = (host: unknown) => ({ requester: { id: 'ines' }, record: { id: '7', host } })

/** The trigger data of a run about a record `author` filed, changed since by somebody else. */
const stampedBy = (author: string) => ({
  requester: { id: 'ines' },
  record: { id: '7', created_by: author, updated_by: 'ines' },
})

/** What a run keeps to undo a write whose note, as it was and as it is, quotes `to`. */
const journal = (to: string) =>
  JSON.stringify({ after: { note: `Told ${to}`, n: 1 }, before: { note: `For ${to}`, n: 0 } })

/** `count` runs mia started, a millisecond apart. */
const seedHersOn = async (database: DatabaseService, count: number) => {
  const runs = Array.from({ length: count }, (_, index) => ({
    id: `run-${String(index).padStart(5, '0')}`,
    data: started('mia'),
    at: T0 + index,
  }))
  for (let at = 0; at < count; at += 1000)
    await historyOn(database).seedMany(runs.slice(at, at + 1000))
}

const cases = (databaseOf: () => DatabaseService) => {
  const history = () => historyOn(databaseOf())
  const sweep = (database = databaseOf()) => holdErasuresOverRuns(database, app)

  beforeEach(async () => {
    await history().clear()
    await history().account('ines')
  })

  describe('indexing the runs that never were', () => {
    test('goes a bounded way before an erasure, says what it left, and goes on from there', async () => {
      const h = history()
      await seedHersOn(databaseOf(), 6200)
      expect(await indexPeopleBeforeErasure(databaseOf(), app)).toBe(200)
      expect(await h.marks(INDEXED_REF)).toHaveLength(6000)
      expect(await h.marks(INDEXED_UP_TO_REF)).toEqual(['run-05999'])
      expect(await indexPeopleBeforeErasure(databaseOf(), app)).toBe(0)
      expect(await h.marks(ACCOUNT_REF)).toHaveLength(6200)
      expect(await h.marks(INDEXED_UP_TO_REF)).toEqual(['run-06199'])
      expect(await indexPeopleOfRuns(databaseOf(), app)).toBe(0)
    })

    test('a run that waits is indexed before an erasure, however far in the history it is', async () => {
      const h = history()
      await seedHersOn(databaseOf(), 6200)
      await h.seed({ id: 'waits', data: started('mia'), status: 'waiting-delay', at: T0 + 9000 })
      expect(await indexPeopleBeforeErasure(databaseOf(), app)).toBeGreaterThan(0)
      expect(await h.marks(INDEXED_REF)).toContain('waits')
      expect(await h.marks(INDEXED_REF)).not.toContain('run-06199')
    })

    test('a run arriving late, with an old date, is indexed by the pass over the history', async () => {
      const h = history()
      await seedHersOn(databaseOf(), 3)
      await indexPeopleOfRuns(databaseOf(), app)
      await h.seed({ id: 'late', data: started('mia'), at: T0 - 1 })
      expect(await indexPeopleBeforeErasure(databaseOf(), app)).toBe(0)
      expect(await h.marks(INDEXED_REF)).not.toContain('late')
      expect(await indexPeopleOfRuns(databaseOf(), app)).toBe(1)
      expect(await h.marks(INDEXED_REF)).toContain('late')
      expect(await h.marks(INDEXED_UP_TO_REF)).toEqual(['run-00002'])
    })

    test('the place it is indexed up to stops before a run still going, and goes with its run', async () => {
      const h = history()
      await seedHersOn(databaseOf(), 2)
      await h.seed({ id: 'going', data: started('mia'), status: 'running', at: T0 + 2 })
      await h.seed({ id: 'after', data: started('mia'), at: T0 + 3 })
      await indexPeopleOfRuns(databaseOf(), app)
      expect(await h.marks(INDEXED_REF)).toEqual(['after', 'run-00000', 'run-00001'])
      expect(await h.marks(INDEXED_UP_TO_REF)).toEqual(['run-00001'])
      await h.run(
        sql`UPDATE ${h.table('automation_runs')} SET status = 'failed' WHERE id = 'going'`
      )
      expect(await indexPeopleBeforeErasure(databaseOf(), app)).toBe(0)
      expect(await h.marks(INDEXED_REF)).toContain('going')
      expect(await h.marks(INDEXED_UP_TO_REF)).toEqual(['after'])
      await h.run(sql`DELETE FROM ${h.table('automation_run_steps')} WHERE run_id = 'after'`)
      await h.run(sql`DELETE FROM ${h.table('automation_runs')} WHERE id = 'after'`)
      expect(await indexPeopleBeforeErasure(databaseOf(), app)).toBe(0)
      expect(await h.marks(INDEXED_UP_TO_REF)).toEqual(['going'])
    })

    test('two passes at once index every run, and leave one place', async () => {
      const h = history()
      await seedHersOn(databaseOf(), 700)
      await Promise.all([
        indexPeopleOfRuns(databaseOf(), app),
        indexPeopleBeforeErasure(databaseOf(), app),
      ])
      expect(await h.marks(INDEXED_REF)).toHaveLength(700)
      expect(await h.marks(ACCOUNT_REF)).toHaveLength(700)
      await indexPeopleOfRuns(databaseOf(), app)
      expect(await h.marks(INDEXED_UP_TO_REF)).toEqual(['run-00699'])
    })

    test('a write from somebody else gets through before the pass ends', async () => {
      const h = history()
      await seedHersOn(databaseOf(), 2000)
      let ended = false
      const pass = indexPeopleOfRuns(databaseOf(), app).then(() => {
        ended = true
      })
      await h.seed({ id: 'other', data: started('ines'), at: T0 + 9000 })
      expect(ended).toBe(false)
      await pass
    })

    test('a pass that fails keeps what its earlier transactions marked', async () => {
      const h = history()
      await seedHersOn(databaseOf(), 201)
      const refusal = await indexPeopleOfRuns(stoppingAt(databaseOf(), 2), app).then(
        () => undefined,
        (error: unknown) => String(error)
      )
      expect(refusal).toContain('stopped')
      const marked = (await h.marks(INDEXED_REF)).length
      expect(marked).toBeGreaterThan(0)
      expect(marked).toBeLessThan(201)
      expect(await indexPeopleOfRuns(databaseOf(), app)).toBe(201 - marked)
      expect(await h.marks(INDEXED_REF)).toHaveLength(201)
    })

    test('a fed run takes who its feeder names, and waits for one still going', async () => {
      const h = history()
      await h.seed({ id: 'fed-first', data: { input: 1 }, relay: 'feeder' })
      await h.seed({ id: 'feeder', data: started('mia'), at: T0 })
      await h.seed({ id: 'fed-running', data: { input: 1 }, relay: 'going' })
      await h.seed({ id: 'going', data: started('mia'), status: 'running' })
      await indexPeopleOfRuns(databaseOf(), app)
      expect(await h.marks(ACCOUNT_REF)).toEqual(['fed-first', 'feeder'])
      expect(await h.marks(INDEXED_REF)).toEqual(['fed-first', 'feeder'])
      await h.run(
        sql`UPDATE ${h.table('automation_runs')} SET status = 'completed' WHERE id = 'going'`
      )
      await indexPeopleOfRuns(databaseOf(), app)
      expect(await h.marks(ACCOUNT_REF)).toEqual(['fed-first', 'fed-running', 'feeder', 'going'])
    })

    test('a chain read over two slices waits as a whole for the run at its head', async () => {
      const h = history()
      await h.seed({ id: 'a-head', data: started('mia'), status: 'running', at: T0 })
      await h.seed({ id: 'b-middle', data: { input: 1 }, relay: 'a-head', at: T0 + 1 })
      await h.seedMany(
        Array.from({ length: 200 }, (_, index) => ({
          id: `c-${String(index)}`,
          data: { input: 1 },
          at: T0 + 2 + index,
        }))
      )
      await h.seed({ id: 'd-tail', data: { input: 1 }, relay: 'b-middle', at: T0 + 900 })
      await indexPeopleOfRuns(databaseOf(), app)
      expect(await h.marks(INDEXED_REF)).not.toContain('d-tail')
      await h.run(
        sql`UPDATE ${h.table('automation_runs')} SET status = 'completed' WHERE id = 'a-head'`
      )
      await indexPeopleOfRuns(databaseOf(), app)
      expect(await h.marks(ACCOUNT_REF)).toEqual(['a-head', 'b-middle', 'd-tail'])
    })
  })

  describe('reading the record a run captured', () => {
    test('takes the people of its own table, not a text field of the same name', async () => {
      const h = history()
      await h.erasure('mia', MIA)
      await h.seed({ id: 'visit', data: recordOf({ id: 'mia' }) })
      await h.seed({ id: 'lead', data: recordOf('mia'), automation: 'lead' })
      await h.seed({ id: 'undeclared', data: recordOf('mia'), automation: 'gone' })
      await h.seed({ id: 'hers', data: started('mia'), automation: 'gone' })
      await h.seed({ id: 'filed', data: stampedBy('mia'), automation: 'gone' })
      await h.seed({ id: 'other', data: stampedBy('ines'), automation: 'gone' })
      await sweep()
      expect(await h.read('visit')).toMatchObject({ data: null, erased: true })
      expect(await h.read('hers')).toMatchObject({ data: null, erased: true })
      expect(await h.read('filed')).toMatchObject({ data: null, erased: true })
      expect(await h.read('other')).toMatchObject({ data: stampedBy('ines'), erased: false })
      expect(await h.read('lead')).toMatchObject({ data: recordOf('mia'), erased: false })
      expect(await h.read('undeclared')).toMatchObject({ data: recordOf('mia'), erased: false })
    })

    test('goes on past a run that cannot be read, which is looked at once', async () => {
      const h = history()
      const deep = '['.repeat(3000) + ']'.repeat(3000)
      await h.seed({ id: 'a-odd', data: recordOf('mia'), automation: 'odd', at: T0 })
      await h.seed({ id: 'b-deep', data: recordOf(deep), at: T0 + 1 })
      await h.seed({ id: 'c-hers', data: started('mia'), at: T0 + 2 })
      expect(await indexPeopleOfRuns(databaseOf(), app)).toBe(3)
      expect(await h.marks(INDEXED_REF)).toEqual(['a-odd', 'b-deep', 'c-hers'])
      expect(await h.marks(ACCOUNT_REF)).toEqual(['b-deep', 'c-hers'])
      expect(await indexPeopleOfRuns(databaseOf(), app)).toBe(0)
    })

    test('writes the index of a run naming many people, whatever their number', async () => {
      const h = history()
      const crew = Array.from({ length: 40_000 }, (_, index) => `person-${String(index)}`)
      await h.seed({ id: 'crowd', data: { mentions: crew } })
      await h.seed({ id: 'fed', data: { input: 1 }, relay: 'crowd', at: T0 + 1 })
      expect(await indexPeopleOfRuns(databaseOf(), app)).toBe(2)
      expect((await h.marks(ACCOUNT_REF)).length).toBe(2 * MAX_PEOPLE_NAMED)
    })
  })

  describe('the runs naming an erased account', () => {
    test('are emptied, a waiting one cancelled, and nobody else’s is touched', async () => {
      const h = history()
      await h.erasure('mia', MIA)
      await h.seed({ id: 'hers', data: started('mia'), output: { value: 'Mia' } })
      await h.seed({ id: 'waits', data: started('mia'), status: 'waiting-delay' })
      await h.seed({ id: 'ines', data: started('ines'), output: { value: 'Inès' } })
      await h.seed({ id: 'gone', data: started('nobody-on-record') })
      await sweep()
      expect(await h.read('hers')).toMatchObject({ data: null, output: null, erased: true })
      expect(await h.read('waits')).toMatchObject({
        status: 'cancelled',
        error: ERASED_WAIT_ERROR,
        erased: true,
      })
      expect(await h.read('ines')).toMatchObject({ output: { value: 'Inès' }, erased: false })
      expect(await h.read('gone')).toMatchObject({ data: started('nobody-on-record') })
    })

    test('are emptied in every organisation, and a person who has her account loses none', async () => {
      const h = history()
      // An erasure the log records of Inès, whose account was restored since.
      await h.erasure('mia', MIA)
      await h.erasure('ines', 'ines@desk.example')
      for (const organization of ['quay', 'mill']) {
        const output = { value: organization }
        await h.seed({ id: `mia-${organization}`, data: started('mia'), output, organization })
        await h.seed({ id: `ines-${organization}`, data: started('ines'), output, organization })
      }
      await sweep()
      for (const organization of ['quay', 'mill']) {
        expect(await h.read(`mia-${organization}`)).toMatchObject({ data: null, output: null })
        expect(await h.read(`ines-${organization}`)).toMatchObject({
          data: started('ines'),
          output: { value: organization },
          erased: false,
        })
      }
    })

    test('a second pass changes nothing, the reason a run was cancelled for included', async () => {
      const h = history()
      await h.erasure('mia', MIA)
      await h.seed({ id: 'waits', data: started('mia'), status: 'waiting-approval' })
      await sweep()
      const first = await h.read('waits')
      await sweep()
      expect(await h.read('waits')).toEqual(first)
    })

    test('a run that wrote its values back after the erasure is emptied by the next pass', async () => {
      const h = history()
      await h.erasure('mia', MIA)
      await h.seed({ id: 'hers', data: started('mia'), status: 'running' })
      await sweep()
      expect(await h.read('hers')).toMatchObject({ status: 'running', erased: false })
      await h.run(
        sql`UPDATE ${h.table('automation_runs')} SET status = 'completed' WHERE id = 'hers'`
      )
      await sweep()
      const emptied = await h.read('hers')
      expect(emptied).toMatchObject({ data: null, erased: true })
      await h.run(
        sql`UPDATE ${h.table('automation_run_steps')} SET output = ${databaseOf().dialect.sql.bindJsonb({ value: 'Mia' })} WHERE run_id = 'hers'`
      )
      await sweep()
      expect(await h.read('hers')).toEqual(emptied)
    })

    test('are emptied before the rest of the history is indexed', async () => {
      const h = history()
      await h.erasure('mia', MIA)
      await h.seed({ id: 'known', data: started('mia') })
      await indexPeopleOfRuns(databaseOf(), app)
      await h.seed({ id: 'unread', data: started('mia'), at: T0 + 1 })
      // The pass reads which automation a run is of to index it, and for nothing else.
      let asIndexing: ReturnType<typeof h.read> | undefined
      await sweep(
        unreadable(databaseOf(), 'automation_definitions', 0, () => {
          asIndexing ??= h.read('known')
        })
      )
      expect(await asIndexing).toMatchObject({ data: null, erased: true })
      expect(await h.read('unread')).toMatchObject({ data: started('mia'), erased: false })
      await sweep()
      expect(await h.read('unread')).toMatchObject({ data: null, erased: true })
    })

    test('a held one is discarded', async () => {
      const h = history()
      await h.erasure('mia', MIA)
      await h.seed({ id: 'held', data: started('mia'), status: 'held' })
      await sweep()
      const discarded = await h.read('held')
      expect(discarded).toMatchObject({ status: 'cancelled', data: null })
      await sweep()
      expect(await h.read('held')).toEqual(discarded)
    })

    test('keep nothing in what they or their agents asked approval for, nor in what a step said', async () => {
      const h = history()
      const raise = (id: string, run: string, of: 'run_id' | 'agent_run_id', status: string) =>
        h.run(
          sql`INSERT INTO ${h.table('automation_approval_requests')} (id, ${sql.identifier(of)}, step_index, status, message, action_payload, execution, approvers, created_at)
              VALUES (${id}, ${run}, 0, ${status}, 'Mia', ${h.json({ to: MIA })}, ${h.json({ outcome: 'failed', message: MIA })}, ${h.json([MIA])}, ${h.instant(T0)})`
        )
      const requests = async () =>
        Object.fromEntries(
          (
            await h.run(
              sql`SELECT id, status, message, CAST(action_payload AS TEXT) AS payload, CAST(execution AS TEXT) AS execution, CAST(approvers AS TEXT) AS approvers FROM ${h.table('automation_approval_requests')}`
            )
          ).map(({ id, status, ...values }) => [
            String(id),
            [status, Object.values(values).filter((value) => value !== null).length],
          ])
        )
      await h.erasure('mia', MIA)
      for (const id of ['hers', 'ines'])
        await h.seed({ id, data: started(id === 'hers' ? 'mia' : 'ines') })
      // Two runs emptied before, but for what an agent holds and what a step answered a visitor.
      await h.seed({ id: 'later', data: started('mia') })
      await h.seed({ id: 'visitor', data: started('mia') })
      await sweep()
      await h.run(
        sql`UPDATE ${h.table('automation_run_steps')} SET client_error = ${`${MIA} is unknown`} WHERE run_id = 'visitor'`
      )
      await h.seed({ id: 'parked', data: started('mia'), status: 'waiting-approval' })
      await raise('held', 'hers', 'agent_run_id', 'pending')
      await raise('ran', 'hers', 'agent_run_id', 'approved')
      await raise('step', 'parked', 'run_id', 'pending')
      await raise('left', 'later', 'agent_run_id', 'pending')
      await raise('other', 'ines', 'agent_run_id', 'pending')
      await sweep()
      expect(await requests()).toEqual({
        held: ['rejected', 0],
        ran: ['approved', 0],
        step: ['rejected', 0],
        left: ['rejected', 0],
        other: ['pending', 4],
      })
      const [said] = await h.run(
        sql`SELECT client_error FROM ${h.table('automation_run_steps')} WHERE run_id = 'visitor'`
      )
      expect(said?.['client_error']).toBeNull()
    })

    test('a pass stopped half way empties nobody else’s, and the next one ends the work', async () => {
      const h = history()
      await h.erasure('mia', MIA)
      await h.seedMany(
        Array.from({ length: 201 }, (_, index) => ({
          id: `hers-${String(index)}`,
          data: started('mia'),
          at: T0 + index,
        }))
      )
      await h.seed({ id: 'ines', data: started('ines'), output: { value: 'Inès' } })
      await indexPeopleOfRuns(databaseOf(), app)
      const emptied = async () =>
        (
          await h.run(
            sql`SELECT id FROM ${h.table('automation_runs')} WHERE values_erased_at IS NOT NULL`
          )
        ).length
      // The first transactions empty some of her runs, then the pass stops.
      await sweep(stoppingAt(databaseOf(), 3))
      expect(await emptied()).toBeGreaterThan(0)
      expect(await emptied()).toBeLessThan(201)
      expect(await h.read('ines')).toMatchObject({ output: { value: 'Inès' }, erased: false })
      await sweep()
      expect(await emptied()).toBe(201)
      expect(await h.read('ines')).toMatchObject({ output: { value: 'Inès' }, erased: false })
    })

    for (const [what, table, answered] of [
      ['the audit log', 'audit_log', 0],
      ['the accounts', 'user', 0],
      ['a part of the accounts', 'user', 1],
    ] as const)
      test(`nothing is emptied when ${what} cannot be read, and the next pass empties them`, async () => {
        const h = history()
        await h.erasure('mia', MIA)
        await h.seed({ id: 'hers', data: started('mia') })
        await h.seed({ id: 'lists', data: { threadParticipants: [MIA] } })
        await sweep(unreadable(databaseOf(), table, answered))
        expect(await h.read('hers')).toMatchObject({ data: started('mia'), erased: false })
        expect(await h.read('lists')).toMatchObject({ data: { threadParticipants: [MIA] } })
        await sweep()
        expect(await h.read('hers')).toMatchObject({ data: null, erased: true })
      })

    test('nothing is emptied when no account at all is found', async () => {
      const h = history()
      await h.erasure('mia', MIA)
      await h.seed({ id: 'hers', data: started('mia') })
      await h.run(sql`DELETE FROM ${databaseOf().dialect.sql.authTableRef('user')}`)
      await sweep()
      expect(await h.read('hers')).toMatchObject({ data: started('mia'), erased: false })
    })
  })

  describe('the runs only listing an erased person in a thread', () => {
    test('lose her address and keep everything else', async () => {
      const h = history()
      await h.erasure('mia', MIA)
      await h.seed({
        id: 'thread',
        data: { comment: { body: 'Friday?' }, threadParticipants: ['ines@desk.example', MIA] },
        error: `Refused: ${MIA}, ines@desk.example`,
        logs: [{ message: `telling ${MIA}` }],
        output: { to: `ines@desk.example, ${MIA}`, count: 2 },
      })
      await sweep()
      expect(await h.read('thread')).toMatchObject({
        data: { comment: { body: 'Friday?' }, threadParticipants: ['ines@desk.example'] },
        logs: [{ message: 'telling ' }],
        output: { to: 'ines@desk.example', count: 2 },
        status: 'completed',
        erased: false,
      })
      expect(JSON.stringify(await h.read('thread'))).not.toContain('mia@')
    })

    test('keep no copy of it in what they hold to undo their writes', async () => {
      const h = history()
      const writes = async () =>
        Object.fromEntries(
          (
            await h.run(sql`SELECT id, previous, bytes FROM ${h.table('automation_run_writes')}`)
          ).map((row) => [String(row['id']), [row['previous'], Number(row['bytes'])]])
        )
      await h.erasure('mia', MIA)
      await h.seed({
        id: 'thread',
        data: { threadParticipants: ['ines@desk.example', MIA] },
        status: 'waiting-delay',
      })
      for (const [seq, to] of [MIA, 'lamia@desk.example'].entries())
        await h.run(
          sql`INSERT INTO ${h.table('automation_run_writes')} (id, run_id, seq, table_name, record_id, kind, previous, bytes, created_at)
              VALUES (${`w${seq}`}, 'thread', ${seq}, 'visits', '1', 'update', ${journal(to)}, ${journal(to).length}, ${h.instant(T0)})`
        )
      await sweep()
      expect(await writes()).toEqual({
        w0: [journal(''), journal('').length],
        w1: [journal('lamia@desk.example'), journal('lamia@desk.example').length],
      })
    })

    test('the record owner, alone on a first comment, leaves an empty list', async () => {
      const h = history()
      await h.erasure('mia', MIA)
      await h.seed({ id: 'first', data: { threadParticipants: ['Mia@Desk.example'] } })
      await sweep()
      expect(await h.read('first')).toMatchObject({
        data: { threadParticipants: [] },
        erased: false,
      })
    })

    test('an address ending the same way stays, in the same run and in another', async () => {
      const h = history()
      const lamia = 'lamia@desk.example'
      await h.erasure('mia', MIA)
      await h.seed({
        id: 'both',
        data: { threadParticipants: [lamia, MIA] },
        output: { to: lamia },
      })
      await h.seed({ id: 'other', data: { threadParticipants: [lamia] } })
      await sweep()
      expect(await h.read('both')).toMatchObject({
        data: { threadParticipants: [lamia] },
        output: { to: lamia },
      })
      expect(await h.read('other')).toMatchObject({ data: { threadParticipants: [lamia] } })
    })

    test('a run created after the erasure is left alone', async () => {
      const h = history()
      await h.erasure('mia', MIA, T0)
      await h.seed({ id: 'later', data: { threadParticipants: [MIA] }, at: T0 + 5000 })
      await sweep()
      expect(await h.read('later')).toMatchObject({ data: { threadParticipants: [MIA] } })
    })

    test('a run waiting on an approval goes on waiting, its request without her', async () => {
      const h = history()
      await h.erasure('mia', MIA)
      await h.seed({
        id: 'asks',
        data: { threadParticipants: [MIA, 'ines@desk.example'] },
        status: 'waiting-approval',
      })
      await h.run(
        sql`INSERT INTO ${h.table('automation_approval_requests')} (id, run_id, step_index, status, message, created_at)
            VALUES ('q1', 'asks', 1, 'pending', ${`Tell ${MIA}?`}, ${databaseOf().dialect.kind === 'sqlite' ? T0 : new Date(T0).toISOString()})`
      )
      await sweep()
      expect(await h.read('asks')).toMatchObject({
        status: 'waiting-approval',
        data: { threadParticipants: ['ines@desk.example'] },
        erased: false,
      })
      expect(
        await h.run(sql`SELECT status, message FROM ${h.table('automation_approval_requests')}`)
      ).toEqual([{ status: 'pending', message: 'Tell ?' }])
    })

    test('an erasure does the same as it passes', async () => {
      const h = history()
      await h.seed({ id: 'thread', data: { threadParticipants: [MIA, 'ines@desk.example'] } })
      await h.seed({ id: 'hers', data: started('mia') })
      await indexPeopleOfRuns(databaseOf(), app)
      await emptyRunsOfErased(databaseOf(), 'mia', MIA)
      expect(await h.read('thread')).toMatchObject({
        data: { threadParticipants: ['ines@desk.example'] },
        erased: false,
      })
      expect(await h.read('hers')).toMatchObject({ data: null, erased: true })
    })
  })

  describe('the runs a signer’s act started', () => {
    for (const reason of ['account-erasure', 'requested'])
      test(`are emptied once her request records her erased (${reason})`, async () => {
        const h = history()
        // Evidence is never deleted before its date, so each case has a request of its own.
        const requestId = `request-${reason}`
        const { client, dialect } = databaseOf()
        await h.run(
          sql`INSERT INTO ${h.table('signature_requests')} (id, flow_name, table_name, record_id, signing_order, statements, created_at)
              VALUES (${requestId}, 'lease', 'visits', '1', 'parallel', ${dialect.sql.bindJsonb({})}, ${dialect.kind === 'sqlite' ? T0 : new Date(T0).toISOString()})`
        )
        await client.transaction((tx) =>
          appendChainEventOn(tx, dialect, {
            requestId,
            body: {
              type: 'erased',
              at: new Date(T0).toISOString(),
              signer: 'tenant',
              data: { reason },
            },
            nowMs: T0,
          })
        )
        await h.seed({ id: 'hers', data: declined(requestId, 'tenant') })
        await h.seed({ id: 'landlord', data: declined(requestId, 'landlord') })
        await sweep()
        expect(await h.read('hers')).toMatchObject({ data: null, erased: true })
        expect(await h.read('landlord')).toMatchObject({
          data: declined(requestId, 'landlord'),
          erased: false,
        })
      })

    test('are emptied as an administrator erases that one signer, and no other', async () => {
      const h = history()
      const database = databaseOf()
      const requestId = 'request-erased-now'
      await h.run(
        sql`INSERT INTO ${h.table('signature_requests')} (id, flow_name, table_name, record_id, signing_order, statements, created_at)
            VALUES (${requestId}, 'lease', 'visits', '1', 'parallel', ${database.dialect.sql.bindJsonb({})}, ${database.dialect.kind === 'sqlite' ? T0 : new Date(T0).toISOString()})`
      )
      await h.seed({ id: 'hers', data: declined(requestId, 'tenant') })
      await h.seed({ id: 'landlord', data: declined(requestId, 'landlord') })
      await indexPeopleOfRuns(database, app)
      await Effect.runPromise(
        Effect.flatMap(Effect.service(SignatureEvidenceRepository), (repository) =>
          repository.eraseSigner({
            requestId,
            signerId: 'signer-tenant',
            event: {
              ...{ type: 'erased', at: new Date(T0).toISOString(), signer: 'tenant' },
              data: { reason: 'request' },
            },
          })
        ).pipe(
          Effect.provide(
            SignatureEvidenceRepositoryLive.pipe(Layer.provide(Layer.succeed(Database, database)))
          )
        )
      )
      expect(await h.read('hers')).toMatchObject({ data: null, erased: true })
      expect(await h.read('landlord')).toMatchObject({
        data: declined(requestId, 'landlord'),
        erased: false,
      })
    })
  })
}

describe('erasures held over the run history, on SQLite', () => {
  const sqlite = new SqliteDatabase(':memory:')
  migrate(drizzle({ client: sqlite }), {
    migrationsFolder: join(import.meta.dir, '../../../drizzle/sqlite'),
  })
  sqlite.run(
    `INSERT INTO system_automation_definitions (id, name, trigger, actions, created_at, updated_at) VALUES ('note', 'note', '{}', '[]', 0, 0), ('lead', 'lead', '{}', '[]', 0, 0), ('odd', 'odd', '{}', '[]', 0, 0), ('gone', 'gone', '{}', '[]', 0, 0)`
  )
  const database: DatabaseService = {
    client: makeSerializedSqliteClient(sqlite, {
      logQuery: () => undefined,
    }) as unknown as PortableDb,
    dialect: dialectOf('sqlite'),
  }
  afterAll(() => sqlite.close())
  cases(() => database)
})

const dockerReachable = postgresContainerGate(
  'automation-run-erasure-sweep',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

describe.skipIf(!dockerReachable)('erasures held over the run history, on PostgreSQL', () => {
  let container: StartedPostgreSqlContainer
  let client: SQL

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    const url = container.getConnectionUri()
    await Effect.runPromise(runMigrations({ dialect: 'postgres', databaseUrl: url }))
    client = new SQL(url)
    await client.unsafe(
      `INSERT INTO system.automation_definitions (id, name, trigger, actions) VALUES ('note', 'note', '{}'::jsonb, '[]'::jsonb), ('lead', 'lead', '{}'::jsonb, '[]'::jsonb), ('odd', 'odd', '{}'::jsonb, '[]'::jsonb), ('gone', 'gone', '{}'::jsonb, '[]'::jsonb)`
    )
  }, 180_000)

  afterAll(async () => {
    await client?.close()
    await container?.stop()
  })

  cases(() => ({
    client: drizzlePg({ client }) as unknown as PortableDb,
    dialect: dialectOf('postgres'),
  }))
})
