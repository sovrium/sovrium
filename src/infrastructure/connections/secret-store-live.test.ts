/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Effect, Fiber } from 'effect'
import { SecretStore } from '@/application/ports/services/secret-store'
import { parseSecretStore } from '@/domain/models/process-env/secret-store'
import { SecretStoreLive } from './secret-store-live'

describe('SecretStoreLive', () => {
  const ORIGINAL = process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND']
  let asked = 0
  let failing = false
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch() {
      asked += 1
      await Bun.sleep(50)
      return failing
        ? new Response('', { status: 503 })
        : Response.json({ data: { data: { token: 'crm-vault-token' } } })
    },
  })
  const store = (cacheSeconds: string) =>
    parseSecretStore({
      SECRETS_PROVIDER: 'vault',
      VAULT_ADDR: `http://127.0.0.1:${String(server.port)}`,
      VAULT_TOKEN: 'operator-token',
      SECRETS_CACHE_SECONDS: cacheSeconds,
    })!
  beforeAll(() => {
    process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND'] = '1'
  })
  afterAll(async () => {
    if (ORIGINAL === undefined) delete process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND']
    else process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND'] = ORIGINAL
    await server.stop(true)
  })

  /** Five concurrent reads of one path, on one layer: their results. */
  const fiveAtOnce = (cacheSeconds: string) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const secrets = yield* SecretStore
        return yield* Effect.all(
          Array.from({ length: 5 }, () =>
            Effect.result(secrets.read(store(cacheSeconds), 'sales/crm'))
          ),
          { concurrency: 'unbounded' }
        )
      }).pipe(Effect.provide(SecretStoreLive))
    )

  test('concurrent misses for one path cause one store read, whose answer each receives', async () => {
    asked = 0
    failing = false
    const reads = await fiveAtOnce('300')
    expect(asked).toBe(1)
    expect(reads.every((read) => read._tag === 'Success')).toBe(true)
  })

  test('a failed read answers each waiting run, and is not kept', async () => {
    asked = 0
    failing = true
    const reads = await fiveAtOnce('0')
    expect(asked).toBe(1)
    expect(reads.every((read) => read._tag === 'Failure')).toBe(true)
  })
})

describe('SecretStoreLive when the first caller stops waiting', () => {
  const ORIGINAL = process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND']
  let asked = 0
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch() {
      asked += 1
      await Bun.sleep(150)
      return Response.json({ data: { data: { token: 'crm-vault-token' } } })
    },
  })
  const store = parseSecretStore({
    SECRETS_PROVIDER: 'vault',
    VAULT_ADDR: `http://127.0.0.1:${String(server.port)}`,
    VAULT_TOKEN: 'operator-token',
    SECRETS_CACHE_SECONDS: '0',
  })!
  beforeAll(() => {
    process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND'] = '1'
  })
  afterAll(async () => {
    if (ORIGINAL === undefined) delete process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND']
    else process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND'] = ORIGINAL
    await server.stop(true)
  })

  test('the runs waiting with it still get the one read’s answer', async () => {
    const outcome = await Effect.runPromise(
      Effect.gen(function* () {
        const secrets = yield* SecretStore
        const first = yield* Effect.forkChild(secrets.read(store, 'sales/crm'))
        yield* Effect.sleep('20 millis')
        const others = yield* Effect.forkChild(
          Effect.all(
            Array.from({ length: 3 }, () => Effect.result(secrets.read(store, 'sales/crm'))),
            { concurrency: 'unbounded' }
          )
        )
        yield* Effect.sleep('20 millis')
        yield* Fiber.interrupt(first)
        return yield* Fiber.join(others)
      }).pipe(Effect.provide(SecretStoreLive))
    )
    expect(asked).toBe(1)
    expect(outcome.map((read) => read._tag)).toEqual(['Success', 'Success', 'Success'])
  })
})
