/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Effect, Layer } from 'effect'
import { BootstrapTokenRepository } from '@/application/ports/repositories/auth/bootstrap-token-repository'
import { AccountProvisioner } from '@/application/ports/services/account-provisioner'
import { ProcessEnv } from '@/application/ports/services/process-env'
import {
  generateBootstrapTokenIfNeeded,
  hashBootstrapToken,
  mintFirstAccountToken,
} from '@/application/use-cases/auth/bootstrap-token'
import { bootstrapAdminAndToken } from '@/application/use-cases/server/boot-bootstrap'
import { resetDbCache } from '@/infrastructure/database/drizzle/db'
import { DatabaseUnownedLive } from '@/infrastructure/database/drizzle/layer'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import { LoggerSilent } from '@/infrastructure/logging/logger'
import { AuthRepositoryLive } from './auth-repository-live'
import { BootstrapTokenRepositoryLive } from './bootstrap-token-repository-live'

/**
 * The first-account token against a real SQLite database: one boot's token
 * replaces the token an earlier boot left, so one is live at a time; a boot
 * under the armed desktop marker prints none and leaves none, and the
 * desktop's ask on its channel then mints one; a `--watch` reload leaves the
 * token state exactly as it is.
 */

const saved = process.env.DATABASE_URL
const dir = mkdtempSync(join(tmpdir(), 'sovrium-bootstrap-token-'))
const dbPath = join(dir, 'bootstrap.db')

beforeAll(async () => {
  process.env.DATABASE_URL = `file:${dbPath}`
  resetDbCache()
  await Effect.runPromise(runMigrations({ dialect: 'sqlite', path: dbPath }))
})

afterAll(() => {
  if (saved === undefined) delete process.env.DATABASE_URL
  else process.env.DATABASE_URL = saved
  rmSync(dir, { recursive: true, force: true })
  resetDbCache()
})

const layer = Layer.mergeAll(BootstrapTokenRepositoryLive, AuthRepositoryLive).pipe(
  Layer.provide(DatabaseUnownedLive)
)

/** The tokens a person could still claim. */
const liveTokens = (): number => {
  const db = new Database(dbPath, { readonly: true })
  try {
    return (
      db
        .query(
          `SELECT COUNT(*) AS n FROM system_sovrium_bootstrap_tokens WHERE used_at IS NULL AND expires_at > ?`
        )
        .get(Date.now()) as { n: number }
    ).n
  } finally {
    db.close()
  }
}

/** A boot with no account and no administrator in the environment; `desktopAsks` under the armed desktop marker. */
const bootOnce = (desktopAsks = false) =>
  Effect.runPromise(
    generateBootstrapTokenIfNeeded({
      hasAuthAdminEmailEnv: false,
      userTableIsEmpty: true,
      desktopAsks,
    }).pipe(Effect.provide(layer))
  )

describe('the first-account token on SQLite', () => {
  test('a second boot leaves exactly one live token, its own', async () => {
    const first = await bootOnce()
    const second = await bootOnce()
    expect(first.kind).toBe('generated')
    expect(second.kind).toBe('generated')
    expect(liveTokens()).toBe(1)
  })

  test('an armed desktop boot prints no token and leaves none live', async () => {
    await bootOnce()
    const desktop = await bootOnce(true)
    expect(desktop).toEqual({ kind: 'skipped', reason: 'desktop-asks' })
    expect(liveTokens()).toBe(0)
  })

  test("the desktop's ask after an armed boot mints one live token", async () => {
    await bootOnce(true)
    const minted = await Effect.runPromise(
      mintFirstAccountToken().pipe(
        Effect.provideService(ProcessEnv, { SOVRIUM_INSTALL_METHOD: 'desktop' }),
        Effect.provide(layer)
      )
    )
    expect(minted.kind).toBe('minted')
    expect(liveTokens()).toBe(1)
  })

  test('a reload leaves the token the start printed claimable, and prints none', async () => {
    const printed = await serverBoot(TERMINAL, false)
    expect(printed).toMatch(/^[0-9a-f]{64}$/)
    expect(await serverBoot(TERMINAL, true)).toBeUndefined()
    expect(await claimable(printed ?? '')).toBe(true)
    expect(liveTokens()).toBe(1)
  })

  test('an armed desktop reload leaves the token the desktop asked for claimable', async () => {
    expect(await serverBoot(DESKTOP, false)).toBeUndefined()
    const asked = await Effect.runPromise(
      mintFirstAccountToken().pipe(
        Effect.provideService(ProcessEnv, DESKTOP),
        Effect.provide(layer)
      )
    )
    if (asked.kind !== 'minted') throw new Error('expected a minted token')
    expect(await serverBoot(DESKTOP, true)).toBeUndefined()
    expect(await claimable(asked.plaintext)).toBe(true)
    expect(liveTokens()).toBe(1)
  })
})

const TERMINAL = { SOVRIUM_INSTALL_METHOD: 'binary' }
const DESKTOP = { SOVRIUM_INSTALL_METHOD: 'desktop' }

/** A server's admin-and-token step, as a start (`reload` false) or a `--watch` reload runs it. */
const serverBoot = (env: Readonly<Record<string, string>>, reload: boolean) =>
  Effect.runPromise(
    bootstrapAdminAndToken(
      { name: 'studio', auth: { strategies: [] } } as never,
      {
        debug: () => Effect.void,
        info: () => Effect.void,
        warn: () => Effect.void,
        error: () => Effect.void,
      },
      { reload }
    ).pipe(
      Effect.provideService(ProcessEnv, env),
      Effect.provide(LoggerSilent),
      Effect.provideService(AccountProvisioner, {} as AccountProvisioner['Service']),
      Effect.provide(layer)
    )
  )

/** Whether the token `plaintext` could still create the first account. */
const claimable = (plaintext: string) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const repo = yield* BootstrapTokenRepository
      return yield* repo.findClaimable(hashBootstrapToken(plaintext))
    }).pipe(
      Effect.as(true),
      Effect.orElseSucceed(() => false),
      Effect.provide(layer)
    )
  )
