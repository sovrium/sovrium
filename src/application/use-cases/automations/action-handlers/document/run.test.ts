/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { AssetStore } from '@/application/ports/services/asset-store'
import { documentAssetResolver } from './run'

const LOGO = {
  path: 'images/logo 1.png',
  kind: 'image' as const,
  contentType: 'image/png',
  bytes: new Uint8Array([1, 2, 3]),
}

const resolver = Effect.runSync(
  documentAssetResolver.pipe(
    Effect.provideService(AssetStore, {
      get: (path) => (path === LOGO.path ? LOGO : undefined),
      realpaths: new Set<string>(),
    })
  )
)

describe('documentAssetResolver', () => {
  test('serves a declared asset by its percent-encoded path', async () => {
    const served = await resolver('https://render.sovrium.invalid/images/logo%201.png?v=2')
    expect(served?.contentType).toBe('image/png')
  })

  test('a malformed escape names no asset instead of throwing', async () => {
    expect(await resolver('https://render.sovrium.invalid/images/%zz.png')).toBeUndefined()
  })

  test('a URL outside the render origin is never served', async () => {
    expect(await resolver('https://cdn.example/images/logo%201.png')).toBeUndefined()
  })
})
