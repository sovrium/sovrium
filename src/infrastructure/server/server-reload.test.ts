/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Exit } from 'effect'
import { createServerReload, servedReloadApp } from './server-reload'
import type { App } from '@/domain/models/app'

const newsroom = {
  name: 'newsroom',
  auth: { strategies: [{ type: 'emailAndPassword' }], apiKeys: true },
  tables: [{ id: 1, name: 'posts', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] }],
} as unknown as App

describe('the app a reload serves', () => {
  test('is derived under the operator switches, as a boot derives it', async () => {
    const served = await Effect.runPromise(servedReloadApp(newsroom, { SOVRIUM_API_KEYS: 'off' }))
    expect(served.auth?.apiKeys).toBeUndefined()
    const unswitched = await Effect.runPromise(servedReloadApp(newsroom, {}))
    expect(unswitched.auth?.apiKeys).toBe(true)
  })

  test('is refused under a switch the boot refuses', async () => {
    const exit = await Effect.runPromiseExit(
      servedReloadApp(newsroom, { SOVRIUM_API_KEYS: 'maybe' })
    )
    expect(Exit.isFailure(exit)).toBe(true)
  })

  test('is refused by the boot environment checks', async () => {
    const exit = await Effect.runPromiseExit(
      servedReloadApp(newsroom, { SOVRIUM_TIMEZONE: 'Mars/Olympus_Mons' })
    )
    expect(Exit.isFailure(exit)).toBe(true)
  })
})

/** A reload bound to stubs, recording the apps it built and swapped in. */
const recordingReload = (env: Readonly<Record<string, string | undefined>>) => {
  const built: App[] = []
  const swapped: App[] = []
  const reload = createServerReload({
    server: { port: 0 } as never,
    buildHonoApp: async (app) => {
      built.push(app)
      return {} as never
    },
    swapHandler: (_hono, app) => {
      swapped.push(app)
    },
    database: {} as never,
    configPath: '',
    silent: true,
    env,
  })
  return { reload, built, swapped }
}

describe('the reload builder', () => {
  test('builds and swaps in the served app, never the decoded one', async () => {
    const { reload, built, swapped } = recordingReload({ SOVRIUM_API_KEYS: 'off' })
    await Effect.runPromiseExit(reload(newsroom, 'hash'))
    expect(built).toHaveLength(1)
    expect(built[0]?.auth?.apiKeys).toBeUndefined()
    expect(swapped[0]?.auth?.apiKeys).toBeUndefined()
  })

  test('a refused environment builds nothing and swaps nothing', async () => {
    const { reload, built, swapped } = recordingReload({ SOVRIUM_API_KEYS: 'maybe' })
    const exit = await Effect.runPromiseExit(reload(newsroom, 'hash'))
    expect(Exit.isFailure(exit)).toBe(true)
    expect(built).toEqual([])
    expect(swapped).toEqual([])
  })
})
