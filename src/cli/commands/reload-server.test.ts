/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { decodeAppConfigObject } from '@/application/use-cases/config/decode-app-config'
import { preflightHotReload } from './reload-preflight'
import { reloadServer } from './reload-server'
import type { StartOptions } from '@/application/use-cases/server/start-server-options'
import type { App, AppEncoded } from '@/domain/models/app'
import type { SimpleServer } from '@/index'

const BEFORE: AppEncoded = { name: 'watched-shop', description: 'Before the save' } as AppEncoded

const decoded = (raw: AppEncoded): App => {
  const result = decodeAppConfigObject(raw)
  if (!result.valid) throw new Error(result.errors.join('\n'))
  return result.app
}

describe('a hot save a start-up check refuses', () => {
  const saved = { timezone: process.env['SOVRIUM_TIMEZONE'] }
  let dir = ''

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'sovrium-reload-gates-'))
  })

  afterEach(async () => {
    if (saved.timezone === undefined) delete process.env['SOVRIUM_TIMEZONE']
    else process.env['SOVRIUM_TIMEZONE'] = saved.timezone
    await rm(dir, { recursive: true, force: true })
  })

  test('keeps the server and is a refused configuration in the check its own words', async () => {
    const file = join(dir, 'app.yaml')
    await writeFile(file, 'name: watched-shop\ndescription: After the save\n')
    process.env['SOVRIUM_TIMEZONE'] = 'Mars/Olympus_Mons'
    const swaps: unknown[] = []
    const server = { reload: async (app: unknown) => void swaps.push(app) } as SimpleServer
    const verdicts: string[] = []
    const outcome = await reloadServer({
      filePath: file,
      currentServer: server,
      currentApp: decoded(BEFORE),
      currentRawApp: BEFORE,
      currentAnchor: { configHash: 'before', configPath: file },
      options: { publicDirOptOut: true } as StartOptions,
      announce: (verdict) => void verdicts.push(verdict.kind),
    })
    expect(verdicts).toEqual(['hot'])
    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.phase).toBe('preflight')
    expect(outcome.serverState).toBe('kept')
    expect(outcome.server).toBe(server)
    expect(outcome.refusals.join('\n')).toContain('Mars/Olympus_Mons')
    expect(outcome.findings.length).toBeGreaterThan(0)
    expect(swaps).toEqual([])
  })

  test('a save every check accepts reads no refusal', async () => {
    delete process.env['SOVRIUM_TIMEZONE']
    expect(await preflightHotReload(decoded(BEFORE), {})).toEqual([])
    expect(
      (await preflightHotReload(decoded(BEFORE), { SOVRIUM_TIMEZONE: 'Nowhere/Land' })).join('\n')
    ).toContain('Nowhere/Land')
  })
})
