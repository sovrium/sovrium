/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  RENDER_DOCUMENT_CSP,
  decideInterception,
  interceptionCommand,
  type InterceptionContext,
  stripRemoteReferences,
} from './renderer-request-interception'
import type { RenderAsset } from '@/application/ports/services/document-renderer'

const DOCUMENT = 'https://render.sovrium.invalid/document.html'
const LOGO: RenderAsset = { bytes: new Uint8Array([1, 2, 3]), contentType: 'image/png' }

const context = (
  overrides: Partial<InterceptionContext> & { readonly remoteHits?: string[] } = {}
): InterceptionContext => ({
  documentUrl: DOCUMENT,
  sandbox: {},
  remoteTimeoutMs: 1000,
  remoteMaxBytes: 1024,
  fetchRemote: async (url) => {
    overrides.remoteHits?.push(url)
    return LOGO
  },
  ...overrides,
})

describe('decideInterception', () => {
  test('serves the document at its synthetic URL', async () => {
    expect(await decideInterception(DOCUMENT, context())).toEqual({ kind: 'document' })
  })

  test('lets data: and blob: through and always fails file:', async () => {
    expect(await decideInterception('data:image/png;base64,AAAA', context())).toEqual({
      kind: 'continue',
    })
    expect(await decideInterception('blob:https://x/1', context())).toEqual({ kind: 'continue' })
    expect(
      await decideInterception(
        'file:///etc/passwd',
        context({ sandbox: { allowRemoteAssets: true } })
      )
    ).toEqual({ kind: 'fail' })
  })

  test('fails a remote URL without allowRemoteAssets, and never fetches it', async () => {
    const remoteHits: string[] = []
    expect(
      await decideInterception('https://cdn.example.com/brand.css', context({ remoteHits }))
    ).toEqual({ kind: 'fail' })
    expect(remoteHits).toEqual([])
  })

  test('fetches a remote URL through the engine with allowRemoteAssets (positive control)', async () => {
    const remoteHits: string[] = []
    expect(
      await decideInterception(
        'https://cdn.example.com/logo.png',
        context({ remoteHits, sandbox: { allowRemoteAssets: true } })
      )
    ).toEqual({ kind: 'fulfil', asset: LOGO })
    expect(remoteHits).toEqual(['https://cdn.example.com/logo.png'])
  })

  test('the asset resolver wins, and a request it declines is failed', async () => {
    const sandbox = {
      assetResolver: async (url: string) => (url.endsWith('/logo.png') ? LOGO : undefined),
    }
    expect(
      await decideInterception('https://render.sovrium.invalid/logo.png', context({ sandbox }))
    ).toEqual({ kind: 'fulfil', asset: LOGO })
    expect(
      await decideInterception('https://render.sovrium.invalid/other.png', context({ sandbox }))
    ).toEqual({ kind: 'fail' })
  })

  test('the reserved origin is never fetched remotely, even when allowed', async () => {
    const remoteHits: string[] = []
    expect(
      await decideInterception(
        'https://render.sovrium.invalid/missing.png',
        context({ remoteHits, sandbox: { allowRemoteAssets: true } })
      )
    ).toEqual({ kind: 'fail' })
    expect(remoteHits).toEqual([])
  })

  test('a resolver or a fetch that throws fails the request instead of the render', async () => {
    expect(
      await decideInterception(
        'https://cdn.example.com/x.png',
        context({
          sandbox: {
            allowRemoteAssets: true,
            assetResolver: async () => {
              throw new Error('boom')
            },
          },
          fetchRemote: async () => {
            throw new Error('refused')
          },
        })
      )
    ).toEqual({ kind: 'fail' })
  })
})

describe('interceptionCommand', () => {
  test('fulfils the document with the HTML and the script-free CSP', () => {
    const { method, params } = interceptionCommand('r1', { kind: 'document' }, '<p>hé</p>')
    expect(method).toBe('Fetch.fulfillRequest')
    expect(Buffer.from(String(params['body']), 'base64').toString('utf8')).toBe('<p>hé</p>')
    expect(params['responseHeaders']).toContainEqual({
      name: 'Content-Security-Policy',
      value: RENDER_DOCUMENT_CSP,
    })
    expect(RENDER_DOCUMENT_CSP).toContain("script-src 'none'")
  })

  test('fails with BlockedByClient and continues inline URLs', () => {
    expect(interceptionCommand('r2', { kind: 'fail' }, '')).toEqual({
      method: 'Fetch.failRequest',
      params: { requestId: 'r2', errorReason: 'BlockedByClient' },
    })
    expect(interceptionCommand('r3', { kind: 'continue' }, '').method).toBe('Fetch.continueRequest')
  })

  test('fulfils an asset with its own type and no CSP', () => {
    const { params } = interceptionCommand('r4', { kind: 'fulfil', asset: LOGO }, '')
    expect(params['responseHeaders']).toContainEqual({ name: 'Content-Type', value: 'image/png' })
    expect(params['body']).toBe(Buffer.from([1, 2, 3]).toString('base64'))
  })
})

describe('stripRemoteReferences', () => {
  test('removes network references and keeps assets and data URLs', async () => {
    const html = await stripRemoteReferences(
      '<link rel="stylesheet" href="https://x/brand.css"><img src="//x/a.png"><img src="images/logo.png">' +
        '<img src="data:image/png;base64,AA"><img srcset="a.png 1x, https://x/b.png 2x">'
    )
    expect(html).not.toContain('https://x')
    expect(html).not.toContain('//x/a.png')
    expect(html).toContain('src="images/logo.png"')
    expect(html).toContain('src="data:image/png;base64,AA"')
  })
})

describe('stripRemoteReferences with remote assets allowed', () => {
  test('keeps what keep accepts and strips the rest', async () => {
    const html = await stripRemoteReferences(
      '<img src="https://ok.example/a.png"><img src="http://10.0.0.1/b.png">',
      (url) => url.includes('ok.example')
    )
    expect(html).toContain('https://ok.example/a.png')
    expect(html).not.toContain('10.0.0.1')
  })

  test('waits for a keep that answers asynchronously, as a resolved name does', async () => {
    const html = await stripRemoteReferences(
      '<img src="https://ok.example/a.png"><img srcset="https://ok.example/1x.png 1x, https://intranet.example/2x.png 2x">',
      async (url) => {
        await Bun.sleep(1)
        return !url.includes('intranet')
      }
    )
    expect(html).toContain('src="https://ok.example/a.png"')
    expect(html).not.toContain('srcset')
  })
})

describe('stripRemoteReferences resolves references as the browser does', () => {
  test('a scheme without slashes, a slash-backslash and a double backslash are other hosts', async () => {
    const html = await stripRemoteReferences(
      '<img src="http:evil.example/a.png"><img src="/\\evil.example/b.png">' +
        '<img src="\\\\evil.example\\c.png"><img src="images/logo.png">' +
        '<img src="https://render.sovrium.invalid/images/seal.png">'
    )
    expect(html).not.toContain('evil.example')
    expect(html).toContain('src="images/logo.png"')
    expect(html).toContain('src="https://render.sovrium.invalid/images/seal.png"')
  })

  test('keep is asked about the resolved URL', async () => {
    const asked: string[] = []
    await stripRemoteReferences('<img src="//cdn.example/a.png">', (url) => {
      asked.push(url)
      return true
    })
    expect(asked).toEqual(['https://cdn.example/a.png'])
  })

  test('preconnect, dns-prefetch, prefetch and prerender links are dropped even when allowed', async () => {
    const html = await stripRemoteReferences(
      '<link rel="preconnect" href="https://a.example"><link rel="DNS-Prefetch" href="//b.example">' +
        '<link rel="prefetch" href="https://c.example/x"><link rel="prerender" href="https://d.example">' +
        '<link rel="stylesheet" href="https://e.example/s.css">',
      () => true
    )
    expect(html).not.toMatch(/[abcd]\.example/)
    expect(html).toContain('https://e.example/s.css')
  })
})
