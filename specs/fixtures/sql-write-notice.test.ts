/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  freshNotificationKey,
  notificationKeyOf,
  signedPayload,
} from '@/infrastructure/database/notification-signature'
import { readWriteNotice, WRITES_CHANNEL } from '@/infrastructure/server/cache/write-notice'
import {
  ALL_TABLES_PAYLOAD,
  announceSqlWrites,
  HAS_SIGNING_KEY,
  isProvablyRead,
  mayHaveWritten,
  SEND_WRITE_NOTICE,
  type ListeningClient,
  type NoticeClient,
} from './sql-write-notice'

describe('isProvablyRead', () => {
  test('a read sends no notice', () => {
    const reads = [
      'SELECT * FROM orders',
      '  select count(*) from "orders" where status = $1',
      "SELECT 'insert into x' AS text",
      '-- update the rows\nSELECT 1',
      '/* delete */ SELECT id FROM t',
      'SELECT updated_at, deleted_by FROM t',
      'SHOW server_version',
      'SET LOCAL ROLE app_user',
      'RESET ROLE',
      'EXPLAIN SELECT 1',
      '',
    ]
    for (const statement of reads) expect(isProvablyRead(statement), statement).toBe(true)
  })

  test('anything else is treated as a write', () => {
    const writes = [
      "INSERT INTO orders (name) VALUES ('a')",
      'UPDATE orders SET name = $1',
      'DELETE FROM orders',
      'TRUNCATE orders',
      'WITH moved AS (DELETE FROM a RETURNING *) SELECT * FROM moved',
      'SELECT * INTO copy_of_orders FROM orders',
      'SELECT * FROM orders FOR UPDATE',
      "SELECT setval('orders_id_seq', 10)",
      'EXPLAIN ANALYZE DELETE FROM orders',
      'CREATE TABLE t (id int)',
      'ALTER TABLE t ADD COLUMN c int',
      'CALL refresh_all()',
      'DO $$ BEGIN PERFORM 1; END $$',
      'COPY orders FROM STDIN',
      'VACUUM',
    ]
    for (const statement of writes) expect(isProvablyRead(statement), statement).toBe(false)
  })
})

describe('mayHaveWritten', () => {
  test('one writing statement in a list makes the call a write', () => {
    expect(mayHaveWritten(['SET LOCAL ROLE x', 'SELECT 1'])).toBe(false)
    expect(mayHaveWritten(['SET LOCAL ROLE x', 'UPDATE t SET a = 1'])).toBe(true)
    expect(mayHaveWritten('SELECT 1')).toBe(false)
  })
})

describe('the notice statement', () => {
  test('notifies the product channel with a bound payload the database signs', () => {
    expect(SEND_WRITE_NOTICE).toStartWith(`SELECT pg_notify('${WRITES_CHANNEL}', `)
    expect(SEND_WRITE_NOTICE).toContain('"system"."notification_signing_key"')
    expect(SEND_WRITE_NOTICE).toContain('$1::text')
    expect(SEND_WRITE_NOTICE).not.toContain(ALL_TABLES_PAYLOAD)
  })

  test('the payload is the one the server reads as "every table may have moved"', () => {
    const fresh = freshNotificationKey()
    const key = notificationKeyOf(fresh)
    expect(key).toBeDefined()
    if (key === undefined) return
    expect(readWriteNotice(key, signedPayload(key, ALL_TABLES_PAYLOAD))).toEqual({ kind: 'all' })
  })
})

interface Call {
  readonly who: 'client' | 'listener'
  readonly text: string
  readonly values?: unknown[]
}

/** A pair of fake `pg` clients: the listener hears whatever the client notifies. */
const fakePair = (options: {
  readonly keyRows?: readonly unknown[]
  readonly keyError?: { readonly code: string }
  readonly deliver?: boolean
  readonly notifyError?: { readonly code: string }
}) => {
  const calls: Call[] = []
  const state = { connected: false, ended: false }
  const heard: ((message: { readonly payload?: string }) => void)[] = []
  const client: NoticeClient = {
    query: async (text, values) => {
      calls.push({ who: 'client', text, values })
      if (text === HAS_SIGNING_KEY) {
        if (options.keyError) throw options.keyError
        return { rows: options.keyRows ?? [{}] }
      }
      if (text === SEND_WRITE_NOTICE) {
        if (options.notifyError) throw options.notifyError
        if (options.deliver !== false) {
          heard.forEach((listener) =>
            listener({ payload: `${'a'.repeat(64)} ${String(values?.[0])}` })
          )
        }
      }
      return { rows: [] }
    },
  }
  const listener: ListeningClient = {
    connect: async () => {
      state.connected = true
    },
    end: async () => {
      state.ended = true
    },
    on: (_event, callback) => {
      heard.push(callback)
    },
    query: async (text, values) => {
      calls.push({ who: 'listener', text, values })
      return { rows: [] }
    },
  }
  return { client, listener, calls, state }
}

describe('announceSqlWrites', () => {
  test('listens BEFORE it notifies, and returns once the peer heard the notice', async () => {
    const pair = fakePair({})
    expect(await announceSqlWrites(pair.client, pair.listener)).toBe(true)
    expect(pair.calls.map((call) => `${call.who}: ${call.text}`)).toEqual([
      'client: RESET ROLE',
      `client: ${HAS_SIGNING_KEY}`,
      `listener: LISTEN ${WRITES_CHANNEL}`,
      `client: ${SEND_WRITE_NOTICE}`,
    ])
    expect(pair.calls.at(-1)?.values).toEqual([ALL_TABLES_PAYLOAD])
    expect(pair.state.ended).toBe(true)
  })

  test('sends nothing, and opens no second connection, on a database with no key table', async () => {
    for (const code of ['42P01', '3F000']) {
      const pair = fakePair({ keyError: { code } })
      expect(await announceSqlWrites(pair.client, pair.listener)).toBe(false)
      expect(pair.state.connected).toBe(false)
      expect(pair.calls.some((call) => call.text === SEND_WRITE_NOTICE)).toBe(false)
    }
  })

  test('sends nothing when the key table holds no key yet', async () => {
    const pair = fakePair({ keyRows: [] })
    expect(await announceSqlWrites(pair.client, pair.listener)).toBe(false)
    expect(pair.state.connected).toBe(false)
  })

  test('any other failure reading the key is NOT swallowed', async () => {
    const pair = fakePair({ keyError: { code: '08006' } })
    await expect(announceSqlWrites(pair.client, pair.listener)).rejects.toEqual({ code: '08006' })
  })

  test('FAILS, naming the cause, when the notice does not come back', async () => {
    const pair = fakePair({ deliver: false })
    await expect(announceSqlWrites(pair.client, pair.listener, 20)).rejects.toThrow(
      /did not come back within 20 ms/
    )
    expect(pair.state.ended).toBe(true)
  })

  test('a role that cannot read the key fails with the opt-out named', async () => {
    const pair = fakePair({ notifyError: { code: '42501' } })
    await expect(announceSqlWrites(pair.client, pair.listener)).rejects.toThrow(/announce: false/)
    expect(pair.state.ended).toBe(true)
  })
})
