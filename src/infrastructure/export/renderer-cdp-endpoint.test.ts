/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { resolveCdpWebSocketUrl, resolveUrlHost } from './renderer-cdp-endpoint'

const resolver =
  (table: Record<string, string>) =>
  async (hostname: string): Promise<string> => {
    const address = table[hostname]
    if (address === undefined) throw new Error(`ENOTFOUND ${hostname}`)
    return address
  }

/** A resolver that must not be called. */
const never = async (): Promise<string> => {
  throw new Error('resolved')
}

describe('resolveUrlHost', () => {
  test('replaces a hostname with the address it resolves to', async () => {
    const url = await resolveUrlHost(
      new URL('http://renderer:9222'),
      resolver({ renderer: '172.18.0.4' })
    )
    expect(url.href).toBe('http://172.18.0.4:9222/')
  })

  test('brackets an IPv6 address', async () => {
    const url = await resolveUrlHost(
      new URL('ws://renderer:9222/x'),
      resolver({ renderer: 'fd00::4' })
    )
    expect(url.host).toBe('[fd00::4]:9222')
  })

  test('leaves an IP or localhost untouched, without resolving', async () => {
    expect((await resolveUrlHost(new URL('http://10.0.0.2:9222'), never)).hostname).toBe('10.0.0.2')
    expect((await resolveUrlHost(new URL('http://[::1]:9222'), never)).hostname).toBe('[::1]')
    expect((await resolveUrlHost(new URL('http://localhost:9222'), never)).hostname).toBe(
      'localhost'
    )
  })
})

describe('resolveCdpWebSocketUrl', () => {
  test('a ws:// address is used as given once its host is an IP', async () => {
    expect(
      await resolveCdpWebSocketUrl('ws://renderer:9222/devtools/browser/abc', {
        timeoutMs: 1000,
        resolve: resolver({ renderer: '172.18.0.4' }),
        fetchVersion: async () => {
          throw new Error('no discovery for a ws address')
        },
      })
    ).toBe('ws://172.18.0.4:9222/devtools/browser/abc')
  })

  test('an http:// address is discovered by IP and the answer pointed back at that IP', async () => {
    const asked: string[] = []
    const socket = await resolveCdpWebSocketUrl('http://renderer:9222', {
      timeoutMs: 1000,
      resolve: resolver({ renderer: '172.18.0.4' }),
      fetchVersion: async (url) => {
        asked.push(url)
        return { webSocketDebuggerUrl: 'ws://0.0.0.0:9222/devtools/browser/abc' }
      },
    })
    expect(asked).toEqual(['http://172.18.0.4:9222/json/version'])
    expect(socket).toBe('ws://172.18.0.4:9222/devtools/browser/abc')
  })

  test('a discovery answer without a socket address is an error', async () => {
    await expect(
      resolveCdpWebSocketUrl('http://10.0.0.2:9222', {
        timeoutMs: 1000,
        fetchVersion: async () => ({ Browser: 'HeadlessChrome' }),
      })
    ).rejects.toThrow('webSocketDebuggerUrl')
  })

  test('an unresolvable name rejects', async () => {
    await expect(
      resolveCdpWebSocketUrl('http://missing:9222', { timeoutMs: 1000, resolve: resolver({}) })
    ).rejects.toThrow('ENOTFOUND')
  })
})

describe('TLS addresses keep their name', () => {
  test('a wss:// address is used as written, never rewritten to an IP', async () => {
    expect(
      await resolveCdpWebSocketUrl('wss://chrome.example.com/devtools/browser/abc', {
        timeoutMs: 1000,
        resolve: never,
      })
    ).toBe('wss://chrome.example.com/devtools/browser/abc')
  })

  test('an https:// address is discovered by name and its answer kept on that name', async () => {
    const asked: string[] = []
    const url = await resolveCdpWebSocketUrl('https://chrome.example.com', {
      timeoutMs: 1000,
      resolve: never,
      fetchVersion: async (href) => {
        asked.push(href)
        return { webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/browser/abc' }
      },
    })
    expect(asked).toEqual(['https://chrome.example.com/json/version'])
    expect(url).toBe('wss://chrome.example.com/devtools/browser/abc')
  })

  test('a discovery error does not print the password of the address', async () => {
    const failure = resolveCdpWebSocketUrl('http://ops:hunter2@10.0.0.2:9222', {
      timeoutMs: 1000,
      fetchVersion: async () => ({}),
    })
    await expect(failure).rejects.toThrow('webSocketDebuggerUrl')
    await expect(failure).rejects.not.toThrow('hunter2')
  })
})
