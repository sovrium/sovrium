/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { defaultKeyHasher } from '@better-auth/api-key'
import { describe, expect, test } from 'bun:test'
import { applyApiKeyAccountBoundary } from './api-key-account-boundary-guard'
import type { AuthMiddlewareCtx } from './hook-context'

const KEY = 'sk_presented_key_value_0000000000000000'

const ctxOf = async (input: {
  readonly path?: string
  readonly key?: string
  readonly body?: unknown
  readonly storedKeyOf?: Readonly<Record<string, string>>
}): Promise<AuthMiddlewareCtx> => {
  const rows = input.storedKeyOf ?? {}
  return {
    path: input.path,
    headers: new Headers(input.key === undefined ? {} : { 'x-api-key': input.key }),
    body: input.body,
    context: {
      adapter: {
        findOne: async ({
          where,
        }: {
          readonly where: ReadonlyArray<{ readonly value: string }>
        }) => {
          const id = where[0]?.value ?? ''
          return id in rows ? { key: rows[id] } : null
        },
      },
    },
  } as unknown as AuthMiddlewareCtx
}

const refused = async (ctx: AuthMiddlewareCtx): Promise<boolean> =>
  applyApiKeyAccountBoundary(ctx).then(
    () => false,
    () => true
  )

describe('applyApiKeyAccountBoundary', () => {
  test('leaves a request without a key alone, whatever the path', async () => {
    expect(await refused(await ctxOf({ path: '/passkey/generate-register-options' }))).toBe(false)
  })

  test('lets a key ask whose key it is', async () => {
    expect(await refused(await ctxOf({ path: '/get-session', key: KEY }))).toBe(false)
  })

  test('refuses a key every account route, minting a key included', async () => {
    const paths = [
      '/api-key/create',
      '/api-key/list',
      '/update-user',
      '/passkey/generate-register-options',
      '/passkey/verify-registration',
      '/two-factor/enable',
      '/link-social',
      '/sign-out',
    ]
    const answers = await Promise.all(
      paths.map(async (path) => refused(await ctxOf({ path, key: KEY })))
    )
    expect(answers).toEqual(paths.map(() => true))
  })

  test('lets a key revoke itself, and only itself', async () => {
    const storedKeyOf = { own: await defaultKeyHasher(KEY), other: await defaultKeyHasher('sk_x') }
    const own = await ctxOf({
      path: '/api-key/delete',
      key: KEY,
      body: { keyId: 'own' },
      storedKeyOf,
    })
    const other = await ctxOf({
      path: '/api-key/delete',
      key: KEY,
      body: { keyId: 'other' },
      storedKeyOf,
    })
    const unknown = await ctxOf({ path: '/api-key/delete', key: KEY, body: { keyId: 'gone' } })
    expect(await refused(own)).toBe(false)
    expect(await refused(other)).toBe(true)
    expect(await refused(unknown)).toBe(true)
  })

  test('leaves a path-less server-only call to its caller', async () => {
    expect(await refused(await ctxOf({ key: KEY }))).toBe(false)
  })
})
