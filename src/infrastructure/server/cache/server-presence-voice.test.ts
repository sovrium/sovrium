/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { SLOW_WORD_MS, makeServerVoice, type VoiceHandles } from './server-presence-voice'

/** A pool whose words take `delayMs`, and whose reserved connections record what they carry. */
const makePool = (options: { delayMs: number }) => {
  const log = { pooled: 0, kept: 0, reserved: 0, released: 0, failKept: false }
  const pool = {
    notify: async () => {
      log.pooled += 1
      await Bun.sleep(options.delayMs)
    },
    reserve: () => {
      log.reserved += 1
      return Promise.resolve({
        notify: () => {
          log.kept += 1
          return log.failKept ? Promise.reject(new Error('Connection closed')) : Promise.resolve()
        },
        release: () => {
          log.released += 1
          return Promise.resolve()
        },
      })
    },
  } as unknown as VoiceHandles['pool']
  return { log, pool, options }
}

describe('makeServerVoice', () => {
  test('words that answer at once go through the pool, and no connection is kept', async () => {
    const { log, pool } = makePool({ delayMs: 0 })
    const voice = makeServerVoice({ pool, connections: 3 })
    await voice.notify('servers', 'a:1')
    await voice.notify('servers', 'a:2')
    expect(log).toMatchObject({ pooled: 2, reserved: 0, kept: 0 })
  })

  test('once a word waited its turn, the next ones go on a connection kept for them', async () => {
    const { log, pool, options } = makePool({ delayMs: SLOW_WORD_MS + 60 })
    const voice = makeServerVoice({ pool, connections: 3 })
    await voice.notify('servers', 'a:1')
    expect(log).toMatchObject({ pooled: 1, reserved: 1 })
    options.delayMs = 0
    await voice.notify('servers', 'a:2')
    await voice.notify('servers', 'a:3')
    expect(log).toMatchObject({ pooled: 1, reserved: 1, kept: 2, released: 0 })
  })

  test('the kept connection is given back when the server stops speaking', async () => {
    const { log, pool, options } = makePool({ delayMs: SLOW_WORD_MS + 60 })
    const voice = makeServerVoice({ pool, connections: 3 })
    await voice.notify('servers', 'a:1')
    await voice.rest()
    expect(log.released).toBe(1)
    await voice.rest()
    expect(log.released).toBe(1)
    // The next spell starts on the pool again.
    options.delayMs = 0
    await voice.notify('servers', 'a:2')
    expect(log).toMatchObject({ pooled: 2, kept: 0 })
  })

  test('a kept connection that fails is given back, and the word is told as failed', async () => {
    const { log, pool, options } = makePool({ delayMs: SLOW_WORD_MS + 60 })
    const voice = makeServerVoice({ pool, connections: 3 })
    await voice.notify('servers', 'a:1')
    log.failKept = true
    await expect(voice.notify('servers', 'a:2')).rejects.toThrow('Connection closed')
    await Bun.sleep(10)
    expect(log.released).toBe(1)
    options.delayMs = 0
    await voice.notify('servers', 'a:3')
    expect(log.pooled).toBe(2)
  })

  test('a connection is kept for the words while a transaction needs it, and given back after the last', async () => {
    const { log, pool, options } = makePool({ delayMs: 0 })
    const voice = makeServerVoice({ pool, connections: 3 })
    const [first, second] = await Promise.all([voice.keepFor(), voice.keepFor()])
    // One reservation for both.
    expect(log).toMatchObject({ reserved: 1, released: 0 })
    options.delayMs = SLOW_WORD_MS + 60
    await voice.notify('servers', 'a:1')
    expect(log).toMatchObject({ pooled: 0, kept: 1 })
    first?.()
    expect(log.released).toBe(0)
    second?.()
    await Bun.sleep(1)
    expect(log.released).toBe(1)
    options.delayMs = 0
    await voice.notify('servers', 'a:2')
    expect(log.pooled).toBe(1)
  })

  test('the server stopping speaking keeps the connection a transaction still needs', async () => {
    const { log, pool } = makePool({ delayMs: 0 })
    const voice = makeServerVoice({ pool, connections: 3 })
    const release = await voice.keepFor()
    await voice.rest()
    expect(log.released).toBe(0)
    await voice.notify('servers', 'a:1')
    expect(log.kept).toBe(1)
    release?.()
    await Bun.sleep(1)
    expect(log.released).toBe(1)
  })

  test('a kept connection that fails while a transaction needs one is replaced', async () => {
    const { log, pool } = makePool({ delayMs: 0 })
    const voice = makeServerVoice({ pool, connections: 3 })
    await voice.keepFor()
    log.failKept = true
    await expect(voice.notify('servers', 'a:1')).rejects.toThrow('Connection closed')
    await Bun.sleep(10)
    expect(log).toMatchObject({ reserved: 2, released: 1 })
  })

  test('a pool of two keeps none for a word that waited its turn: a long statement may hold the other', async () => {
    const { log, pool } = makePool({ delayMs: SLOW_WORD_MS + 60 })
    const voice = makeServerVoice({ pool, connections: 2 })
    await voice.notify('servers', 'one')
    await voice.notify('servers', 'two')
    expect(log).toMatchObject({ pooled: 2, reserved: 0, kept: 0 })
  })

  test('a pool of two keeps one while a transaction needs it, and gives it back after', async () => {
    const { log, pool } = makePool({ delayMs: 0 })
    const voice = makeServerVoice({ pool, connections: 2 })
    const release = await voice.keepFor()
    await voice.notify('servers', 'one')
    release?.()
    await voice.notify('servers', 'two')
    expect(log).toMatchObject({ pooled: 1, reserved: 1, kept: 1, released: 1 })
  })

  test('a pool with no connection to spare keeps none for a transaction', async () => {
    const { log, pool } = makePool({ delayMs: 0 })
    const voice = makeServerVoice({ pool, connections: 1 })
    expect(await voice.keepFor()).toBeUndefined()
    expect(log.reserved).toBe(0)
  })

  test('a pool with no connection to spare keeps none: its words share it', async () => {
    const { log, pool } = makePool({ delayMs: SLOW_WORD_MS + 60 })
    const voice = makeServerVoice({ pool, connections: 1 })
    await voice.notify('servers', 'a:1')
    await voice.notify('servers', 'a:2')
    expect(log).toMatchObject({ pooled: 2, reserved: 0 })
  })
})
