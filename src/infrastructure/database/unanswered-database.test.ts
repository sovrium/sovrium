/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { copyTakenValues } from './dropped-data-copy'
import { countLiveRecords } from './live-record-counts'
import { readStoredNames } from './live-stored-names'
import { readTakenTables } from './live-taken-schema'
import { answersOf, withinOneChange } from './unanswered-database'

const ADDRESS = 'postgres://nobody@127.0.0.1:1/none'

/** One message of PostgreSQL's protocol: its letter, its length, what it says. */
const message = (letter: string, said: Buffer): Buffer => {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(said.length + 4)
  return Buffer.concat([Buffer.from(letter), length, said])
}

const NOTE = { name: 'note', type: 'single-line-text' }
const LEAVING = [{ table: 'clients', column: 'note', before: NOTE, after: undefined }]

/** A PostgreSQL that `answer` speaks for, and how many sessions were asked of it. */
const server = (answer: (asked: Buffer) => { readonly said: Buffer; readonly ends: boolean }) => {
  const accepted = { count: 0 }
  const listening = Bun.listen({
    hostname: '127.0.0.1',
    port: 0,
    socket: {
      open: () => {
        accepted.count += 1
      },
      data: (socket, asked) => {
        const { said, ends } = answer(asked)
        socket.write(said)
        if (ends) socket.end()
      },
    },
  })
  const databaseUrl = `postgres://nobody:none@127.0.0.1:${String(listening.port)}/none`
  return { accepted, config: { dialect: 'postgres' as const, databaseUrl }, listening }
}

describe('withinOneChange', () => {
  test('remembers a database that gave no answer for the rest of the change alone', async () => {
    await withinOneChange(async () => {
      expect(answersOf(ADDRESS).isUnanswered()).toBe(false)
      answersOf(ADDRESS).noAnswer()
      // A change within the change is the same one.
      expect(await withinOneChange(async () => answersOf(ADDRESS).isUnanswered())).toBe(true)
      expect(answersOf('postgres://nobody@127.0.0.1:1/other').isUnanswered()).toBe(false)
    })
    expect(await withinOneChange(async () => answersOf(ADDRESS).isUnanswered())).toBe(false)
  })

  test('remembers nothing outside a change', () => {
    answersOf(ADDRESS).noAnswer()
    expect(answersOf(ADDRESS).isUnanswered()).toBe(false)
  })

  test('is what every reading of one change asks first, the copy of the values alone always asking', async () => {
    // Refuses every session, as PostgreSQL words it: a database not read, without the wait.
    const refusal = message('E', Buffer.from('SFATAL\0C28000\0Mno\0\0'))
    const { accepted, config, listening } = server(() => ({ said: refusal, ends: true }))
    const readAll = async (): Promise<readonly unknown[]> => [
      await Effect.runPromise(readStoredNames(config)),
      await Effect.runPromise(readTakenTables(config)),
      await Effect.runPromise(countLiveRecords(config, [{ table: 'clients' }])),
    ]
    try {
      const unread = [{ kind: 'unread' }, { kind: 'unread' }, [null]]
      const once = await withinOneChange(async () => {
        expect(await readAll()).toEqual(unread)
        const asked = accepted.count
        expect(await Effect.runPromise(copyTakenValues(config, LEAVING))).toEqual([
          { count: null, copy: { table: 'clients', column: 'note', rows: [] } },
        ])
        expect(accepted.count).toBe(asked * 2)
        return asked
      })
      expect(once).toBeGreaterThan(0)
      expect(await readAll()).toEqual(unread)
      expect(accepted.count).toBe(once * 5)
    } finally {
      listening.stop(true)
    }
  })

  test('a reading that began and then failed leaves the database read', async () => {
    const [ready, inTransaction] = ['I', 'T'].map((status) => message('Z', Buffer.from(status)))
    const stopped = message('E', Buffer.from('SERROR\0C57014\0Mstopped\0\0'))
    const session = Buffer.concat([message('R', Buffer.alloc(4)), ready ?? Buffer.alloc(0)])
    // Opens a session and a transaction, then stops every statement of it.
    const { config, listening } = server((asked) => {
      if (asked[0] === 0) return { said: session, ends: false }
      const text = asked.toString('latin1')
      const done = text.includes('BEGIN') ? 'BEGIN' : text.includes('ROLLBACK') ? 'ROLLBACK' : ''
      const said =
        done === ''
          ? [stopped, inTransaction]
          : [message('C', Buffer.from(`${done}\0`)), done === 'BEGIN' ? inTransaction : ready]
      return { said: Buffer.concat(said.map((part) => part ?? Buffer.alloc(0))), ends: false }
    })
    try {
      await withinOneChange(async () => {
        const counted = await Effect.runPromise(countLiveRecords(config, [{ table: 'clients' }]))
        expect(counted).toEqual([null])
        expect(answersOf(config.databaseUrl).isUnanswered()).toBe(false)
      })
    } finally {
      listening.stop(true)
    }
  })
})
