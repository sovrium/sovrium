/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test'
import { startupParameters } from './postgres-client-options'
import { HEALTH_STATEMENT, READER_SETTINGS, unreadSetting } from './replica-health'
import { healthAnswerOf } from './replica-health-check'
import { probeReplica } from './replica-pool'
import type { ReplicaState } from './replica-state'
import type { SQL } from 'bun'

/**
 * The replica rule reads a statement as PostgreSQL does only under two
 * settings: a name without a schema is in `public`, and a backslash in a
 * string is a character. A replica's connections ask for both, and a replica
 * whose connections hold anything else is left out.
 */

/** A current replica's answer to the health statement, with `settings` over its reader settings. */
const report = (settings: Readonly<Record<string, string>> = {}) => [
  {
    in_recovery: false,
    receive_lsn: null,
    replay_lsn: null,
    receiver_streaming: false,
    seconds_since_replay: null,
    ...READER_SETTINGS,
    ...settings,
  },
]

/** A replica pool whose kept connection answers the health statement with `rows`. */
const poolAnswering = (rows: unknown) => {
  const asked: string[] = []
  const unsafe = (statement: string) => {
    asked.push(statement)
    return Promise.resolve(rows)
  }
  const client = {
    unsafe,
    close: async () => undefined,
    reserve: async () => ({ unsafe, close: async () => undefined, release: async () => undefined }),
  }
  return { client, asked }
}

/** A replica in rotation on `client`, as the routing knows it. */
const replicaOn = (client: unknown): ReplicaState => ({
  position: 2,
  url: 'postgresql://reader:Rpl-s3cret-77@replica-2.cornershop.example/catalog',
  maxLagSeconds: 5,
  client: client as SQL,
  down: false,
  probed: true,
  checkedAt: 0,
  probing: false,
})

const warnings = () => {
  const lines: string[] = []
  const capture = (chunk: unknown): boolean => {
    lines.push(String(chunk))
    return true
  }
  spyOn(process.stdout, 'write').mockImplementation(capture as never)
  spyOn(process.stderr, 'write').mockImplementation(capture as never)
  spyOn(console, 'warn').mockImplementation((...parts: unknown[]) => {
    lines.push(parts.map(String).join(' '))
  })
  return lines
}

afterEach(() => mock.restore())

describe('the settings a replica connection opens with', () => {
  test('a replica pool asks for the public search path and standard strings, read-only', () => {
    expect(startupParameters(true, { max: 2, readOnly: true })).toEqual({
      jit: 'off',
      default_transaction_read_only: 'on',
      search_path: 'public',
      standard_conforming_strings: 'on',
    })
  })

  test("the primary's pools keep the server's own settings", () => {
    expect(startupParameters(true, { max: 4 })).toEqual({ jit: 'off' })
  })

  test('a database that refuses startup parameters is sent none', () => {
    expect(startupParameters(false, { max: 2, readOnly: true })).toBeUndefined()
  })
})

describe('a replica health check reads the settings its connection holds', () => {
  test('the health statement asks for both', () => {
    expect(HEALTH_STATEMENT).toContain("current_setting('search_path') AS search_path")
    expect(HEALTH_STATEMENT).toContain(
      "current_setting('standard_conforming_strings') AS standard_conforming_strings"
    )
  })

  test('only exactly what the rule reads under passes', () => {
    expect(unreadSetting(report()[0] ?? {})).toBeUndefined()
    expect(unreadSetting(report({ search_path: '"$user", public' })[0] ?? {})).toBe('search_path')
    expect(unreadSetting(report({ search_path: 'auth, public' })[0] ?? {})).toBe('search_path')
    expect(unreadSetting(report({ search_path: 'Public' })[0] ?? {})).toBe('search_path')
    expect(unreadSetting(report({ standard_conforming_strings: 'off' })[0] ?? {})).toBe(
      'standard_conforming_strings'
    )
    expect(unreadSetting({ in_recovery: false })).toBe('search_path')
  })

  test('a replica on another search path answers with the setting, not as current', async () => {
    const { client } = poolAnswering(report({ search_path: 'auth, public' }))
    expect(await healthAnswerOf(client, 5)).toBe('search_path')
  })
})

describe('a replica whose connections hold another setting is left out', () => {
  test('by its probe, with one warning naming the setting and never the URL', async () => {
    const lines = warnings()
    const { client } = poolAnswering(report({ search_path: 'auth, public' }))
    const replica = replicaOn(client)

    await probeReplica(replica, { poolSize: 2, maxLagSeconds: 5 }, 1000)
    await probeReplica(replica, { poolSize: 2, maxLagSeconds: 5 }, 1000)

    expect(replica.down).toBe(true)
    const said = lines.filter((line) => line.includes('read replica 2'))
    expect(said).toHaveLength(1)
    expect(said[0]).toContain('search_path = public')
    expect(said.join('')).not.toContain('Rpl-s3cret-77')
    expect(said.join('')).not.toContain('cornershop')
  })

  test('with standard strings off, the same', async () => {
    warnings()
    const { client } = poolAnswering(report({ standard_conforming_strings: 'off' }))
    const replica = replicaOn(client)

    await probeReplica(replica, { poolSize: 2, maxLagSeconds: 5 }, 1000)

    expect(replica.down).toBe(true)
    expect(replica.refusedSetting).toBe('standard_conforming_strings')
  })

  test("and taken back once its connections hold the rule's settings", async () => {
    warnings()
    const replica = replicaOn(poolAnswering(report({ search_path: 'auth, public' })).client)
    await probeReplica(replica, { poolSize: 2, maxLagSeconds: 5 }, 1000)
    replica.client = poolAnswering(report()).client as unknown as SQL

    await probeReplica(replica, { poolSize: 2, maxLagSeconds: 5 }, 1000)

    expect(replica.down).toBe(false)
    expect(replica.refusedSetting).toBeUndefined()
  })
})
