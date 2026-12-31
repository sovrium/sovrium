/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { SQL } from 'bun'
import { afterEach, describe, expect, test } from 'bun:test'
import { getTableName, isTable, type Table } from 'drizzle-orm'
import { getTableConfig } from 'drizzle-orm/pg-core'
import * as authSchema from '@/infrastructure/auth/better-auth/schema'
import { databaseTableName } from '@/infrastructure/database/table-queries/statement/validation'
import { withDbQueryCount } from '@/infrastructure/telemetry/db-query-counter'
import {
  OwnWriteRefusedError,
  PASSES_THROUGH,
  SENDS_GATED,
  gateOwnWrites,
  installOwnWriteAdmission,
  ownWritesAreGated,
  type OwnWriteAdmission,
} from './own-write-admission'
import { ENGINE_ONLY_TABLES, mayChangeKeptRows } from './own-write-statements'

/**
 * A driver handle that records what is sent through it, in order, with the
 * surface the gate works over: tagged calls, `unsafe`, `begin`, `savepoint`,
 * `reserve`.
 */
const makeDriver = () => {
  const sent: string[] = []
  const query = (text: string) => {
    const run = () => {
      sent.push(text)
      return Promise.resolve([{ text }])
    }
    return {
      values: () => run(),
      then: (resolve: (rows: unknown) => unknown, reject?: (cause: unknown) => unknown) =>
        run().then(resolve, reject),
    }
  }
  const call = (strings: TemplateStringsArray | object) =>
    Array.isArray(strings) && 'raw' in strings ? query(strings.join('?')) : { fragment: true }
  // A function of its own per handle: `Object.assign` writes onto it.
  const handle = (label: string): SQL =>
    Object.assign((strings: TemplateStringsArray | object) => call(strings), {
      unsafe: (text: string) => query(text),
      begin: async (...args: readonly unknown[]) => {
        const body = args.at(-1) as (tx: SQL) => Promise<unknown>
        const mode = typeof args[0] === 'string' ? ` ${args[0].toUpperCase()}` : ''
        sent.push(`${label}BEGIN${mode}`)
        try {
          const result = await body(handle(`${label}tx:`))
          sent.push(`${label}COMMIT`)
          return result
        } catch (cause) {
          sent.push(`${label}ROLLBACK`)
          throw cause
        }
      },
      savepoint: (body: (sp: SQL) => Promise<unknown>) => body(handle(`${label}sp:`)),
      reserve: () => Promise.resolve(handle('reserved:')),
      notify: (channel: string) => query(`notify ${channel}`).then(() => undefined),
      file: (name: string) => query(`file ${name}`),
      close: () => Promise.resolve(),
    }) as unknown as SQL
  return { sent, client: handle('') }
}

/** An admission the test opens by hand; with `voice`, it keeps a connection for the words. */
const makeAdmission = (open = false, voice = false) => {
  const state = {
    open,
    asked: 0,
    called: 0,
    holding: 0,
    voices: 0,
    answer: undefined as ((ok: boolean) => void) | undefined,
  }
  const admission: OwnWriteAdmission = {
    open: () => state.open,
    admit: () => {
      state.asked += 1
      return new Promise<boolean>((resolve) => {
        // One answer for every write waiting.
        const earlier = state.answer
        state.answer = (ok) => {
          earlier?.(ok)
          state.open = ok
          resolve(ok)
        }
      })
    },
    called: () => {
      state.called += 1
    },
    holding: () => {
      state.holding += 1
      return () => {
        state.holding -= 1
      }
    },
    ...(voice
      ? {
          keepVoice: () => {
            state.voices += 1
            return Promise.resolve(() => {
              state.voices -= 1
            })
          },
        }
      : {}),
  }
  return { state, admission }
}

const WRITE = 'insert into "deals" ("name") values ($1)'
const READ = 'select "name" from "deals"'

const installed: (() => void)[] = []
const install = (admission: OwnWriteAdmission) => {
  installed.push(installOwnWriteAdmission(admission))
}
afterEach(() => {
  installed.splice(0).forEach((remove) => remove())
})

const aMoment = () => Bun.sleep(15)

describe('gateOwnWrites: a statement sent on its own', () => {
  test('with no admission installed, everything is sent as the driver would', async () => {
    const { sent, client } = makeDriver()
    const gated = gateOwnWrites(client)
    await gated.unsafe(WRITE)
    await gated.unsafe(READ).values()
    expect(sent).toEqual([WRITE, READ])
  })

  test('a write is not sent before the admission lets it leave', async () => {
    const { sent, client } = makeDriver()
    const { state, admission } = makeAdmission()
    install(admission)
    const pending = Promise.resolve(gateOwnWrites(client).unsafe(WRITE))
    await aMoment()
    expect(sent).toEqual([])
    expect(state.asked).toBe(1)
    state.answer?.(true)
    await pending
    expect(sent).toEqual([WRITE])
  })

  test('its rows asked as arrays wait the same', async () => {
    const { sent, client } = makeDriver()
    const { state, admission } = makeAdmission()
    install(admission)
    const pending = Promise.resolve(gateOwnWrites(client).unsafe(WRITE).values())
    await aMoment()
    expect(sent).toEqual([])
    state.answer?.(true)
    await pending
    expect(sent).toEqual([WRITE])
  })

  test('a write the admission refuses is never sent', async () => {
    const { sent, client } = makeDriver()
    const { state, admission } = makeAdmission()
    install(admission)
    const pending = Promise.resolve(gateOwnWrites(client).unsafe(WRITE))
    await aMoment()
    state.answer?.(false)
    await expect(pending).rejects.toBeInstanceOf(OwnWriteRefusedError)
    await aMoment()
    expect(sent).toEqual([])
  })

  test('a write whose server stopped while it waited asks the server running now', async () => {
    const { sent, client } = makeDriver()
    const stopping = makeAdmission()
    const remove = installOwnWriteAdmission(stopping.admission)
    const pending = Promise.resolve(gateOwnWrites(client).unsafe(WRITE))
    await aMoment()
    // The server stops: its admission leaves, and another server starts in the process.
    remove()
    const next = makeAdmission()
    install(next.admission)
    stopping.state.answer?.(false)
    await aMoment()
    expect(sent).toEqual([])
    expect(next.state.asked).toBe(1)
    next.state.answer?.(true)
    await pending
    expect(sent).toEqual([WRITE])
  })

  test('while the admission is open a write is sent at once, and nothing is asked', async () => {
    const { sent, client } = makeDriver()
    const { state, admission } = makeAdmission(true)
    install(admission)
    await gateOwnWrites(client).unsafe(WRITE)
    expect(sent).toEqual([WRITE])
    expect(state.asked).toBe(0)
  })

  test('a read is sent at once, whatever the admission says', async () => {
    const { sent, client } = makeDriver()
    const { state, admission } = makeAdmission()
    install(admission)
    await gateOwnWrites(client).unsafe(READ)
    expect(sent).toEqual([READ])
    expect(state.asked).toBe(0)
  })

  test('a tagged statement is judged like any other', async () => {
    const { sent, client } = makeDriver()
    const { state, admission } = makeAdmission()
    install(admission)
    const gated = gateOwnWrites(client)
    await gated`select 1`
    expect(sent).toEqual(['select 1'])
    const pending = Promise.resolve(gated`update "deals" set "name" = ${'x'}`)
    await aMoment()
    expect(sent).toEqual(['select 1'])
    state.answer?.(true)
    await pending
    expect(sent).toHaveLength(2)
  })
})

describe('gateOwnWrites: a transaction', () => {
  test('that writes is asked once its body has returned, before its commit', async () => {
    const { sent, client } = makeDriver()
    const { state, admission } = makeAdmission()
    install(admission)
    const pending = gateOwnWrites(client).begin(async (tx) => {
      await tx.unsafe(READ)
      await tx.unsafe(WRITE)
      return 'done'
    })
    await aMoment()
    // Its statements ran; its commit waits.
    expect(sent).toEqual(['BEGIN', `${READ}`, `${WRITE}`])
    expect(state.asked).toBe(1)
    state.answer?.(true)
    expect(await pending).toBe('done')
    expect(sent.at(-1)).toBe('COMMIT')
  })

  test('that the admission refuses is rolled back', async () => {
    const { sent, client } = makeDriver()
    const { state, admission } = makeAdmission()
    install(admission)
    const pending = gateOwnWrites(client).begin(async (tx) => {
      await tx.unsafe(WRITE)
    })
    await aMoment()
    state.answer?.(false)
    await expect(pending).rejects.toBeInstanceOf(OwnWriteRefusedError)
    await aMoment()
    expect(sent.at(-1)).toBe('ROLLBACK')
    expect(sent).not.toContain('COMMIT')
  })

  test('that only reads, or writes only the engine’s own tables, asks nothing', async () => {
    const { sent, client } = makeDriver()
    const { state, admission } = makeAdmission()
    install(admission)
    await gateOwnWrites(client).begin(async (tx) => {
      await tx.unsafe(READ)
      await tx.unsafe('update "auth"."session" set "updated_at" = $1')
    })
    expect(state.asked).toBe(0)
    expect(sent.at(-1)).toBe('COMMIT')
  })

  test('a write inside a savepoint is the transaction’s', async () => {
    const { sent, client } = makeDriver()
    const { state, admission } = makeAdmission()
    install(admission)
    const pending = gateOwnWrites(client).begin(async (tx) => {
      await tx.savepoint(async (sp) => {
        await sp.unsafe(WRITE)
      })
    })
    await aMoment()
    expect(sent).not.toContain('COMMIT')
    expect(state.asked).toBe(1)
    state.answer?.(true)
    await pending
    expect(sent.at(-1)).toBe('COMMIT')
  })

  test('on a reserved connection is gated the same', async () => {
    const { sent, client } = makeDriver()
    const { state, admission } = makeAdmission()
    install(admission)
    const reserved = await gateOwnWrites(client).reserve()
    expect(ownWritesAreGated(reserved)).toBe(true)
    const pending = reserved.begin(async (tx) => {
      await tx.unsafe(WRITE)
    })
    await aMoment()
    expect(sent).not.toContain('reserved:COMMIT')
    state.answer?.(true)
    await pending
    expect(sent.at(-1)).toBe('reserved:COMMIT')
  })
})

/** The outgoing server: installed for its own pool, it can never let a write leave. */
const outgoingServer = () => {
  const outgoing = makeDriver()
  const { state, admission } = makeAdmission()
  installed.push(installOwnWriteAdmission(admission, outgoing.client))
  return { outgoing, state }
}

describe('gateOwnWrites: an admission asks only the writes of its own pool', () => {
  test('the next server’s startup write, sent over its fresh pool, is never asked of the outgoing server', async () => {
    const { state } = outgoingServer()
    const next = makeDriver()
    const nextClient = gateOwnWrites(next.client)
    await nextClient.unsafe(WRITE)
    await nextClient`insert into "system"."connections" ("name") values (${'pennylane'})`
    await nextClient.begin(async (tx) => {
      await tx.unsafe(WRITE)
    })
    expect(next.sent).toEqual([
      WRITE,
      'insert into "system"."connections" ("name") values (?)',
      'BEGIN',
      WRITE,
      'COMMIT',
    ])
    expect(state.asked).toBe(0)
  })

  test('a write of the outgoing server’s own pool is still asked of it', async () => {
    const { outgoing, state } = outgoingServer()
    const pending = Promise.resolve(gateOwnWrites(outgoing.client).unsafe(WRITE))
    await aMoment()
    expect(outgoing.sent).toEqual([])
    expect(state.asked).toBe(1)
    state.answer?.(false)
    await expect(pending).rejects.toBeInstanceOf(OwnWriteRefusedError)
  })

  test('once the next server installs its own admission, its writes are asked of that one', async () => {
    const { state: outgoingState } = outgoingServer()
    const next = makeDriver()
    const nextClient = gateOwnWrites(next.client)
    const { state, admission } = makeAdmission()
    installed.push(installOwnWriteAdmission(admission, next.client))
    const pending = Promise.resolve(nextClient.unsafe(WRITE))
    await aMoment()
    expect(next.sent).toEqual([])
    expect(state.asked).toBe(1)
    state.answer?.(true)
    await pending
    expect(next.sent).toEqual([WRITE])
    expect(outgoingState.asked).toBe(0)
  })
})

describe('gateOwnWrites: the connections of the pool', () => {
  test('while the admission is shut, transactions leave one connection free', async () => {
    const { sent, client } = makeDriver()
    const { state, admission } = makeAdmission()
    install(admission)
    const gated = gateOwnWrites(client, 2)
    const first = gated.begin(async (tx) => {
      await tx.unsafe(WRITE)
    })
    const second = gated.begin(async (tx) => {
      await tx.unsafe(READ)
    })
    await aMoment()
    // One holds a connection, its commit waiting; the other has not begun.
    expect(sent.filter((line) => line === 'BEGIN')).toHaveLength(1)
    state.answer?.(true)
    await Promise.all([first, second])
    expect(sent.filter((line) => line === 'BEGIN')).toHaveLength(2)
  })

  test('a transaction kept waiting begins once another ends', async () => {
    const { sent, client } = makeDriver()
    const { admission } = makeAdmission()
    install(admission)
    const gated = gateOwnWrites(client, 2)
    const hold = { release: () => undefined as void }
    const first = gated.begin(async (tx) => {
      await tx.unsafe(READ)
      await new Promise<void>((resolve) => {
        hold.release = resolve
      })
    })
    const second = gated.begin(async (tx) => {
      await tx.unsafe(READ)
    })
    await aMoment()
    expect(sent.filter((line) => line === 'BEGIN')).toHaveLength(1)
    hold.release()
    await Promise.all([first, second])
    expect(sent.filter((line) => line === 'COMMIT')).toHaveLength(2)
  })

  test('while the admission is open, transactions still leave one connection free', async () => {
    const { sent, client } = makeDriver()
    const { admission } = makeAdmission(true)
    install(admission)
    const gated = gateOwnWrites(client, 2)
    const holds: (() => void)[] = []
    const open = [1, 2, 3].map(() =>
      gated.begin(async (tx) => {
        await tx.unsafe(READ)
        await new Promise<void>((resolve) => holds.push(resolve))
      })
    )
    await aMoment()
    expect(sent.filter((line) => line === 'BEGIN')).toHaveLength(1)
    // Each that ends lets the next begin.
    holds.shift()?.()
    await aMoment()
    holds.shift()?.()
    await aMoment()
    holds.shift()?.()
    await Promise.all(open)
    expect(sent.filter((line) => line === 'COMMIT')).toHaveLength(3)
  })

  test('with a connection kept for the words, every other connection may be taken', async () => {
    const { sent, client } = makeDriver()
    const { state, admission } = makeAdmission(false, true)
    install(admission)
    const gated = gateOwnWrites(client, 2)
    const open = [1, 2, 3].map(() =>
      gated.begin(async (tx) => {
        await tx.unsafe(WRITE)
      })
    )
    await aMoment()
    // All three hold a connection and wait for the word, which has its own way out.
    expect(sent.filter((line) => line === 'BEGIN')).toHaveLength(3)
    expect(state.voices).toBe(3)
    state.answer?.(true)
    await Promise.all(open)
    expect(sent.filter((line) => line === 'COMMIT')).toHaveLength(3)
    // Given back once each transaction ended.
    expect(state.voices).toBe(0)
  })

  test('a transaction begun read-only holds no place and keeps no connection for the words', async () => {
    const { sent, client } = makeDriver()
    const { state, admission } = makeAdmission(false, true)
    install(admission)
    const gated = gateOwnWrites(client, 2)
    const holds: (() => void)[] = []
    // A long read-only call, its statement judged a write by its text
    const call = gated.begin('read only', async (tx) => {
      await tx.unsafe(WRITE)
      await new Promise<void>((resolve) => holds.push(resolve))
    })
    await aMoment()
    expect(sent).toEqual(['BEGIN READ ONLY', WRITE])
    expect(state.voices).toBe(0)
    expect(state.asked).toBe(0)
    // Others begin as usual while it runs
    const others = [1, 2].map(() => gated.begin(async (tx) => void (await tx.unsafe(READ))))
    await Promise.all(others)
    holds.shift()?.()
    await call
    expect(sent.filter((line) => line === 'COMMIT')).toHaveLength(3)
    expect(state.asked).toBe(0)
  })

  test('a pool of one keeps no connection for the words', async () => {
    const { client } = makeDriver()
    const { state, admission } = makeAdmission(true, true)
    install(admission)
    await gateOwnWrites(client, 1).begin(async (tx) => {
      await tx.unsafe(WRITE)
    })
    expect(state.voices).toBe(0)
  })

  test('a pool of one: a commit that finds the admission shut is refused at once', async () => {
    const { sent, client } = makeDriver()
    const { state, admission } = makeAdmission(true)
    install(admission)
    const pending = gateOwnWrites(client, 1).begin(async (tx) => {
      await tx.unsafe(WRITE)
      // The admission shuts while the transaction holds the only connection.
      state.open = false
    })
    await expect(pending).rejects.toBeInstanceOf(OwnWriteRefusedError)
    await aMoment()
    expect(state.asked).toBe(0)
    expect(sent.at(-1)).toBe('ROLLBACK')
    expect(sent).not.toContain('COMMIT')
  })

  test('a pool of one: a transaction that reaches its connection after the admission shut begins again once it opens', async () => {
    const { sent, client } = makeDriver()
    const { state, admission } = makeAdmission(true)
    install(admission)
    const runs = { body: 0 }
    // The admission shuts between the place taken and the connection reached, once.
    const begin = client.begin.bind(client)
    const shut = { once: true }
    Object.assign(client, {
      begin: (body: (tx: SQL) => Promise<unknown>) => {
        if (shut.once) state.open = false
        shut.once = false
        return begin(body)
      },
    })
    const pending = gateOwnWrites(client, 1).begin(async (tx) => {
      runs.body += 1
      await tx.unsafe(WRITE)
    })
    await aMoment()
    expect(runs.body).toBe(0)
    expect(sent).toEqual(['BEGIN', 'ROLLBACK'])
    expect(state.asked).toBe(1)
    // The word goes out; the transaction begins again.
    state.answer?.(true)
    await pending
    expect(runs.body).toBe(1)
    expect(sent).toEqual(['BEGIN', 'ROLLBACK', 'BEGIN', WRITE, 'COMMIT'])
  })
})

describe('gateOwnWrites: the server speaks while a write is on its way', () => {
  test('from a statement’s admission until it has answered', async () => {
    const { state, admission } = makeAdmission(true)
    install(admission)
    const seen: number[] = []
    const client = Object.assign(() => undefined, {
      unsafe: () => ({
        values: () => Promise.resolve([]),
        then: (resolve: (rows: unknown) => unknown) => {
          seen.push(state.holding)
          return Promise.resolve([]).then(resolve)
        },
      }),
    }) as unknown as SQL
    await gateOwnWrites(client).unsafe(WRITE)
    expect(seen).toEqual([1])
    expect(state.holding).toBe(0)
  })

  test('from a transaction’s first write until it has ended', async () => {
    const { client } = makeDriver()
    const { state, admission } = makeAdmission(true)
    install(admission)
    const seen: number[] = []
    await gateOwnWrites(client).begin(async (tx) => {
      await tx.unsafe(READ)
      seen.push(state.holding)
      await tx.unsafe(WRITE)
      seen.push(state.holding)
    })
    expect(seen).toEqual([0, 1])
    expect(state.holding).toBe(0)
  })
})

describe('gateOwnWrites: every way a statement can leave', () => {
  test('a member the gate does not know is asked first', async () => {
    const { sent, client } = makeDriver()
    const { state, admission } = makeAdmission()
    install(admission)
    const pending = Promise.resolve(gateOwnWrites(client).file('seed.sql'))
    await aMoment()
    expect(sent).toEqual([])
    state.answer?.(true)
    await pending
    expect(sent).toEqual(['file seed.sql'])
  })

  test('every member of the driver’s handle is either gated, or reviewed as sending no write', () => {
    // A member a later driver adds fails here until it is read and placed: a
    // write must not be reachable through a member nobody looked at.
    const handle = new SQL('postgres://nobody@127.0.0.1:1/none')
    const callable = [...Object.getOwnPropertyNames(handle), ...Object.keys(handle)].filter(
      (name) => typeof Reflect.get(handle, name) === 'function'
    )
    const reviewedAsAskedFirst = new Set([
      'file',
      'commitDistributed',
      'rollbackDistributed',
      'beginDistributed',
      'distributed',
    ])
    const unplaced = [...new Set(callable)].filter(
      (name) =>
        !SENDS_GATED.has(name) && !PASSES_THROUGH.has(name) && !reviewedAsAskedFirst.has(name)
    )
    expect(unplaced).toEqual([])
    expect(callable).toEqual(expect.arrayContaining(['unsafe', 'begin', 'reserve']))
  })

  test('a statement of a request tells the server it is being called', async () => {
    const { client } = makeDriver()
    const { state, admission } = makeAdmission(true)
    install(admission)
    const gated = gateOwnWrites(client)
    await gated.unsafe(READ)
    expect(state.called).toBe(0)
    await withDbQueryCount(async () => {
      await gated.unsafe(READ)
    })
    expect(state.called).toBe(1)
  })
})

describe('mayChangeKeptRows', () => {
  test('a statement that reads, or steers its session, changes nothing', () => {
    expect(
      [
        'select 1',
        '  /* note */ SELECT "name" FROM "deals" WHERE "id" = $1',
        'with a as (select 1) select * from a',
        'select * from "deals" for update',
        "SELECT set_config('role', $1, true)",
        'BEGIN',
        'commit',
        'SET LOCAL statement_timeout = 5',
      ].map(mayChangeKeptRows)
    ).toEqual(Array(8).fill(false))
  })

  test('a write of an app table is asked, however it is spelled', () => {
    expect(
      [
        'INSERT INTO "deals" ("name") VALUES ($1)',
        'update "deals" set "name" = $1',
        'delete from only "deals" where "id" = $1',
        'with gone as (delete from "deals" returning *) select * from gone',
        'insert into "auth"."audit" select * from "deals"; delete from "deals"',
        'select * into "copy" from "deals"',
        'truncate "deals"',
        'alter table "deals" add column "x" int',
        'create index on "deals" ("name")',
        'call refresh_everything()',
      ].map(mayChangeKeptRows)
    ).toEqual(Array(10).fill(true))
  })

  test('a write of none but the engine’s own tables is let through', () => {
    expect(
      [
        'insert into "auth"."session" ("id") values ($1) returning "id"',
        'update "auth"."user" set "name" = $1 where "id" = $2',
        'delete from auth.session where id = $1',
        'insert into auth.verification (id) values ($1) on conflict (id) do update set value = $2',
        'insert into system."analytics_events" ("id") values ($1)',
      ].map(mayChangeKeptRows)
    ).toEqual(Array(5).fill(false))
  })

  test('a table of the engine’s schema that is not named is asked like an app table', () => {
    expect(mayChangeKeptRows('insert into "system"."record_shares" ("id") values ($1)')).toBe(true)
    expect(mayChangeKeptRows('update system."links" set "updated_at" = $1')).toBe(true)
  })
})

describe('the tables let through are never tables an answer is kept about', () => {
  test('every table the sign-in library writes is in a schema let through whole', () => {
    const tables: readonly Table[] = Object.values(authSchema as Record<string, unknown>).filter(
      (value): value is Table => isTable(value)
    )
    expect(tables.length).toBeGreaterThan(5)
    const schemas = new Set(tables.map((table) => getTableConfig(table as never).schema))
    expect([...schemas]).toEqual(['auth'])
    expect(ENGINE_ONLY_TABLES['auth']).toBe('all')
    tables.forEach((table) => {
      const name = getTableName(table)
      expect(mayChangeKeptRows(`insert into "auth"."${name}" ("id") values ($1)`)).toBe(false)
      expect(mayChangeKeptRows(`update "auth"."${name}" set "id" = $1`)).toBe(false)
      expect(mayChangeKeptRows(`delete from "auth"."${name}"`)).toBe(false)
    })
  })

  test('an app table is written with no schema, so no name makes it one of them', () => {
    // An answer is kept about an app's own tables only, and the statement that
    // writes one names it bare: even a table called after an engine one is asked.
    const names = ['deals', 'session', 'user', 'analytics_events', 'read_state', 'Auth Session']
    names.forEach((name) => {
      const physical = databaseTableName(name)
      expect(physical).toMatch(/^[a-z_][a-z0-9_]*$/)
      expect(mayChangeKeptRows(`insert into "${physical}" ("id") values ($1)`)).toBe(true)
      expect(mayChangeKeptRows(`update "${physical}" set "id" = $1`)).toBe(true)
      expect(mayChangeKeptRows(`delete from "${physical}"`)).toBe(true)
    })
  })
})

/** Every source file of `src/` but the tests, with its text. */
const sources = async () => {
  const glob = new Bun.Glob('src/**/*.{ts,tsx}')
  const files = await Array.fromAsync(glob.scan({ cwd: process.cwd() }))
  return Promise.all(
    files
      .filter((file) => !/\.test\.tsx?$/.test(file))
      .toSorted()
      .map(async (file) => ({ file, text: await Bun.file(file).text() }))
  )
}

describe('no write of a running server reaches PostgreSQL around the gate', () => {
  test('a client of the server’s database is opened only where it was reviewed', async () => {
    // Each of these opens its own client, and none of them writes the app's
    // rows while the server serves: the schema steps run before it serves (and
    // on a reload, which every server of the database applies), the probes only
    // read, the listener only listens, and the outside sources are not this
    // database. The derived-indexes step needs a client of its own because a
    // concurrent index build cannot run in a transaction, and on PostgreSQL it
    // runs while the server serves; it sends catalogue reads and DDL on the
    // indexes it named, never a row, so no answer kept about one goes stale. The commands' clients write only where no server
    // serves: the install store is the binary's own, and a restore refuses a server running
    // on its data directory, copies a SQLite backup only into an empty
    // database, and replaces a database that holds tables only when forced. A
    // new client fails here until it is read and placed: a write sent through
    // it would leave without the admission.
    const reviewed = [
      'src/infrastructure/connections/sql-source/sql-source-client.ts',
      'src/infrastructure/database/drizzle/db-bun.ts',
      'src/infrastructure/database/drizzle/migrate-preflight.ts',
      'src/infrastructure/database/drizzle/migration-folder-state.ts',
      // The values an acknowledged removal drops, copied read-only before it and put back
      // when going back on it: the CLI's process, one bounded connection, one transaction each.
      'src/infrastructure/database/dropped-data-copy.ts',
      // What an edit operation reads of the app's records (the counts of a consent card, the
      // owner's address): one bounded connection, a read-only transaction.
      'src/infrastructure/database/live-database-read.ts',
      // Read for the options it resolved, and never connected: no statement goes through it.
      'src/infrastructure/database/postgres-address.ts',
      'src/infrastructure/database/postgres-restore-target.ts',
      'src/infrastructure/database/schema/approval-locks-step.ts',
      'src/infrastructure/database/schema/command-search-fts.ts',
      'src/infrastructure/database/schema/derived-index-runner.ts',
      'src/infrastructure/database/schema/postgres-functions-fence.ts',
      'src/infrastructure/database/schema/postgres-objects-step.ts',
      'src/infrastructure/database/schema/postgres-triggers-step.ts',
      'src/infrastructure/database/schema/schema-dry-run.ts',
      'src/infrastructure/database/schema/schema-initializer-execute.ts',
      'src/infrastructure/database/schema/schema-view-steps.ts',
      'src/infrastructure/database/sql/postgres-client-options.ts',
      'src/infrastructure/database/sql/postgres-connection-budget.ts',
      'src/infrastructure/database/sql/replica-pool.ts',
      'src/infrastructure/database/sqlite-to-postgres-copy.ts',
      'src/infrastructure/egress/import/retool-database.ts',
      'src/infrastructure/filesystem/install-store-clients.ts',
    ]
    const opening = (await sources())
      .filter(({ text }) => /\bnew (Bun\.)?SQL\(/.test(text))
      .map(({ file }) => file)
    expect(opening).toEqual(reviewed)
  })

  test('the pool behind the gate is reached only to say a word or a notice', async () => {
    const reaching = (await sources())
      .filter(({ text }) => /builtDriverHandles\(\)\.primary/.test(text))
      .map(({ file }) => file)
    expect(reaching).toEqual([
      'src/infrastructure/server/cache/command-write-notices.ts',
      'src/infrastructure/server/cache/foreign-writes-postgres-live.ts',
    ])
  })
})
