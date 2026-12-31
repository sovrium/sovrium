/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { desktopFrameSourcesOf } from './app-guard-chain'
import type { App } from '@/domain/models/app'

const DESKTOP = { SOVRIUM_INSTALL_METHOD: 'desktop' }

/** An app whose one page frames `count` distinct sites. */
const framing = (count: number) =>
  ({
    name: 'atelier',
    pages: [
      {
        name: 'home',
        path: '/',
        components: Array.from({ length: count }, (_, index) => ({
          type: 'iframe',
          props: { src: `https://site${String(index)}.example.com/` },
        })),
      },
    ],
  }) as unknown as App

describe('desktopFrameSourcesOf', () => {
  test('lists the frames on a desktop server listening on this computer only', () => {
    const sources = desktopFrameSourcesOf(
      { app: framing(1), listener: { bindHost: '127.0.0.1', listenUnix: undefined } },
      DESKTOP
    )
    expect(sources).toContain('https://site0.example.com')
  })

  test('lists nothing where the desktop session would not be served', () => {
    const local = { app: framing(1), listener: { bindHost: '127.0.0.1', listenUnix: undefined } }
    expect(desktopFrameSourcesOf(local, {})).toBeUndefined()
    expect(
      desktopFrameSourcesOf(local, { ...DESKTOP, BASE_URL: 'https://atelier.example' })
    ).toBeUndefined()
    expect(desktopFrameSourcesOf(local, { ...DESKTOP, TRUSTED_PROXY_HOPS: '1' })).toBeUndefined()
    const everywhere = { bindHost: '0.0.0.0', listenUnix: undefined }
    expect(desktopFrameSourcesOf({ ...local, listener: everywhere }, DESKTOP)).toBeUndefined()
    const socket = { listenUnix: '/tmp/sovrium.sock' }
    expect(desktopFrameSourcesOf({ ...local, listener: socket }, DESKTOP)).toBeUndefined()
  })

  test('over the limit, warns once with a count and no site', () => {
    const warnings: string[] = []
    const sources = desktopFrameSourcesOf({ app: framing(100) }, DESKTOP, (message) =>
      warnings.push(message)
    )
    expect(sources).not.toContain('https://site0.example.com')
    expect(sources?.[0]).toBe("'self'")
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('102')
    expect(warnings[0]).not.toContain('example.com')
  })
})
