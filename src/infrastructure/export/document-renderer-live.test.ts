/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync } from 'node:fs'
import { createServer } from 'node:net'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Effect, Exit, Layer, Scope } from 'effect'
import { chromium } from 'playwright'
import { extractText, getDocumentProxy } from 'unpdf'
import {
  DocumentRenderer,
  PAGE_NUMBER_TOKEN,
  TOTAL_PAGES_TOKEN,
  type DocumentRenderError,
} from '@/application/ports/services/document-renderer'
import { makeDocumentRenderer, resolveWebviewTarget } from './document-renderer-live'
import {
  backendSource,
  chromeSandboxOff,
  explainLaunchFailure,
  holdProcessChrome,
} from './webview-lifecycle'
import type { RendererConfig } from '@/domain/models/process-env/renderer'

/** Run `use` against a renderer built from `env`, releasing it afterwards. */
const withRenderer = <A>(
  env: Record<string, string>,
  use: (renderer: DocumentRenderer['Service']) => Effect.Effect<A, DocumentRenderError>
): Promise<Exit.Exit<A, DocumentRenderError>> =>
  Effect.runPromiseExit(
    Effect.gen(function* () {
      return yield* use(yield* DocumentRenderer)
    }).pipe(Effect.provide(Layer.effect(DocumentRenderer, makeDocumentRenderer(env))))
  )

const errorOf = (exit: Exit.Exit<unknown, DocumentRenderError>): DocumentRenderError => {
  if (Exit.isSuccess(exit)) throw new Error('expected the render to fail')
  const failure = exit.cause.reasons.find((reason) => reason._tag === 'Fail')
  if (failure?._tag !== 'Fail') throw new Error('expected a typed failure')
  return failure.error
}

const ANY_PDF = (renderer: DocumentRenderer['Service']) => renderer.renderPdf('<p>x</p>', {})

describe('provider selection', () => {
  test('RENDERER_PROVIDER=off refuses with renderer_unavailable naming the variables', async () => {
    const error = errorOf(await withRenderer({ RENDERER_PROVIDER: 'off' }, ANY_PDF))
    expect(error._tag).toBe('RendererUnavailableError')
    expect(error.message).toStartWith('renderer_unavailable: ')
    expect(error.message).toMatch(/RENDERER_(PROVIDER|CHROME_PATH|CDP_URL)/)
  })

  test('the reserved puppeteer value and an invalid env are refused the same way', async () => {
    expect(
      errorOf(await withRenderer({ RENDERER_PROVIDER: 'puppeteer' }, ANY_PDF)).message
    ).toContain('RENDERER_PROVIDER=webview')
    expect(
      errorOf(await withRenderer({ RENDERER_PROVIDER: 'wkhtmltopdf' }, ANY_PDF)).message
    ).toContain('renderer_unavailable: RENDERER_PROVIDER=wkhtmltopdf')
  })

  test('gotenberg without a URL names RENDERER_URL', async () => {
    expect(
      errorOf(await withRenderer({ RENDERER_PROVIDER: 'gotenberg' }, ANY_PDF)).message
    ).toContain('RENDERER_URL')
  })

  test('an unreachable Gotenberg is renderer_unavailable', async () => {
    const error = errorOf(
      await withRenderer(
        { RENDERER_PROVIDER: 'gotenberg', RENDERER_URL: 'http://127.0.0.1:1' },
        ANY_PDF
      )
    )
    expect(error._tag).toBe('RendererUnavailableError')
  })

  const config: RendererConfig = {
    provider: undefined,
    timeoutMs: 1,
    maxPages: 1,
    maxOutputBytes: 1,
    concurrency: 1,
  }

  test('a connect address wins, then a spawn path, then detection', () => {
    expect(resolveWebviewTarget({ ...config, cdpUrl: 'http://renderer:9222' }, () => true)).toEqual(
      { kind: 'connect', cdpUrl: 'http://renderer:9222' }
    )
    expect(resolveWebviewTarget({ ...config, chromePath: '/c' }, () => true)).toEqual({
      kind: 'spawn',
      path: '/c',
    })
    expect(
      resolveWebviewTarget(
        config,
        () => true,
        () => '/detected'
      )
    ).toEqual({
      kind: 'spawn',
      path: '/detected',
    })
  })

  test('a missing configured path, or no browser at all, is off with the reason', () => {
    const missing = resolveWebviewTarget({ ...config, chromePath: '/nope' }, () => false)
    expect(missing.kind === 'none' && missing.reason).toContain('RENDERER_CHROME_PATH=/nope')
    const none = resolveWebviewTarget(
      config,
      () => false,
      () => undefined
    )
    expect(none.kind === 'none' && none.reason).toContain('RENDERER_CDP_URL')
  })
})

describe('Gotenberg errors do not leak', () => {
  const stub = { server: undefined as ReturnType<typeof Bun.serve> | undefined, active: 0, peak: 0 }

  beforeAll(() => {
    stub.server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch: async (request) => {
        if (new URL(request.url).pathname.includes('screenshot')) {
          return new Response('echo: <img src="http://10.0.0.9/secret">', { status: 500 })
        }
        stub.active += 1
        stub.peak = Math.max(stub.peak, stub.active)
        await Bun.sleep(150)
        stub.active -= 1
        return new Response('nope', { status: 400 })
      },
    })
  })

  afterAll(() => {
    void stub.server?.stop(true)
  })

  const url = (): string => `http://ops:hunter2@127.0.0.1:${String(stub.server?.port ?? 0)}`

  test("an error answer is reported by status, without Gotenberg's body", async () => {
    const error = errorOf(
      await withRenderer({ RENDERER_PROVIDER: 'gotenberg', RENDERER_URL: url() }, (renderer) =>
        renderer.renderImage('<p>x</p>', { width: 100, height: 100 })
      )
    )
    expect(error.message).toContain('Gotenberg answered 500')
    expect(error.message).not.toContain('secret')
  })

  test('an unreachable Gotenberg is named without its password', async () => {
    const error = errorOf(
      await withRenderer(
        { RENDERER_PROVIDER: 'gotenberg', RENDERER_URL: 'http://ops:hunter2@127.0.0.1:1' },
        ANY_PDF
      )
    )
    expect(error.message).toContain('127.0.0.1:1')
    expect(error.message).not.toContain('hunter2')
  })

  test('two layers built in one process share RENDERER_CONCURRENCY permits', async () => {
    stub.peak = 0
    const env = { RENDERER_PROVIDER: 'gotenberg', RENDERER_URL: url(), RENDERER_CONCURRENCY: '1' }
    await Promise.all([withRenderer(env, ANY_PDF), withRenderer(env, ANY_PDF)])
    expect(stub.peak).toBe(1)
  })

  test('a declared image above the pixel limits is refused before Gotenberg is asked', async () => {
    const error = errorOf(
      await withRenderer({ RENDERER_PROVIDER: 'gotenberg', RENDERER_URL: url() }, (renderer) =>
        renderer.renderImage('<p>x</p>', { width: 100_000, height: 100 })
      )
    )
    expect(error._tag).toBe('RenderLimitExceededError')
  })
})

describe('the CDP connect address', () => {
  test('is resolved once, and again after a render forgot it', async () => {
    const resolved: string[] = []
    const source = backendSource({ kind: 'connect', cdpUrl: 'http://renderer:9222' }, 1000, {
      resolveUrl: async (cdpUrl) => {
        resolved.push(cdpUrl)
        return `ws://10.0.0.${String(resolved.length)}:9222/devtools/browser/x`
      },
    })
    const first = await source.acquire()
    await source.acquire()
    expect(resolved).toHaveLength(1)
    source.invalidate()
    const again = await source.acquire()
    expect(resolved).toHaveLength(2)
    expect(first).toEqual({ type: 'chrome', url: 'ws://10.0.0.1:9222/devtools/browser/x' })
    expect(again).toEqual({ type: 'chrome', url: 'ws://10.0.0.2:9222/devtools/browser/x' })
  })

  test('a discovery runs within the budget it is handed, never past the render timeout', async () => {
    const budgets: number[] = []
    const source = backendSource({ kind: 'connect', cdpUrl: 'http://renderer:9222' }, 1000, {
      resolveUrl: async (_cdpUrl, budgetMs) => {
        budgets.push(budgetMs)
        return 'ws://10.0.0.1:9222/devtools/browser/x'
      },
    })
    await source.acquire()
    source.invalidate()
    await source.acquire(300)
    source.invalidate()
    await source.acquire(5000)
    expect(budgets).toEqual([1000, 300, 1000])
  })
})

/** The switches a spawned Chrome is started with. */
const argvOf = async (sandboxOff: boolean): Promise<readonly string[] | undefined> => {
  const backend = await backendSource({ kind: 'spawn', path: '/c' }, 1000, {
    sandboxOff,
  }).acquire()
  return typeof backend === 'object' && 'argv' in backend ? backend.argv : undefined
}

describe('a spawned Chrome', () => {
  // From Chrome 159, macOS never pauses an intercepted request while Chrome waits on the Keychain.
  test('keeps off the macOS Keychain, sandboxed or not', async () => {
    expect(await argvOf(false)).toContain('--use-mock-keychain')
    expect(await argvOf(true)).toEqual(
      expect.arrayContaining(['--use-mock-keychain', '--no-sandbox'])
    )
  })
})

describe('Chrome sandbox', () => {
  test('stays on unless RENDERER_NO_SANDBOX asks, or Linux runs Chrome as root', () => {
    expect(chromeSandboxOff(false, 'linux', 1000)).toBe(false)
    expect(chromeSandboxOff(false, 'darwin', 0)).toBe(false)
    expect(chromeSandboxOff(false, 'linux', 0)).toBe(true)
    expect(chromeSandboxOff(true, 'linux', 1000)).toBe(true)
    expect(chromeSandboxOff(true, 'darwin', 501)).toBe(true)
  })

  test('a sandboxed Chrome dying at launch on Linux names RENDERER_NO_SANDBOX', () => {
    const pipe = 'Chrome process closed the pipe'
    expect(explainLaunchFailure(pipe, false, 'linux')).toContain('RENDERER_NO_SANDBOX=1')
    expect(explainLaunchFailure(pipe, true, 'linux')).toBe(pipe)
    expect(explainLaunchFailure(pipe, false, 'darwin')).toBe(pipe)
    expect(explainLaunchFailure('navigation failed', false, 'linux')).toBe('navigation failed')
  })
})

/**
 * The real engine: Playwright's own Chromium, which the E2E suite already
 * installs. Skipped — and announced — when it is not on this machine.
 */
const chromePath = ((): string | undefined => {
  try {
    const path = chromium.executablePath()
    return existsSync(path) ? path : undefined
  } catch {
    return undefined
  }
})()

if (chromePath === undefined) {
  console.warn('document-renderer-live.test: no Playwright Chromium found, render tests skipped')
}

/**
 * ONE Chrome for the whole file, closed once at the end.
 *
 * Every `withRenderer` builds a renderer layer and releases it, and the last
 * holder's release kills the process's Chrome (`holdProcessChrome`). Bun
 * forgets a killed Chrome only once its exit is reaped, which a loaded machine
 * can delay past the settle, and refuses the next `new Bun.WebView()`
 * synchronously until then. Holding the process's Chrome here spawns it once,
 * on the first render, and closes it in `afterAll` whatever the tests did. Each
 * test still builds and releases its own layer.
 */
const fileChrome: { scope?: Scope.Closeable } = {}

beforeAll(() => {
  if (chromePath === undefined) return
  const scope = Scope.makeUnsafe()
  Effect.runSync(Scope.provide(holdProcessChrome, scope))
  fileChrome.scope = scope
})

afterAll(async () => {
  if (fileChrome.scope !== undefined)
    await Effect.runPromise(Scope.close(fileChrome.scope, Exit.void))
})

const PT_PER_MM = 72 / 25.4

/**
 * The env of a webview render on Playwright's Chromium. CI runs as a user
 * whose Chrome cannot start its own sandbox, so there the renders take the
 * posture the E2E suite gives the same Chromium (`--no-sandbox`); elsewhere
 * the sandbox stays on unless `RENDERER_NO_SANDBOX` says otherwise.
 */
const env = (extra: Record<string, string> = {}): Record<string, string> => ({
  RENDERER_PROVIDER: 'webview',
  RENDERER_CHROME_PATH: chromePath ?? '',
  RENDERER_NO_SANDBOX: process.env['RENDERER_NO_SANDBOX'] ?? (process.env['CI'] ? '1' : '0'),
  ...extra,
})

describe.skipIf(chromePath === undefined)('webview renders (Playwright Chromium)', () => {
  const hits: string[] = []
  const probe = { server: undefined as ReturnType<typeof Bun.serve> | undefined }

  beforeAll(() => {
    probe.server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch: (request) => {
        hits.push(new URL(request.url).pathname)
        return new Response('body { color: red }', { headers: { 'Content-Type': 'text/css' } })
      },
    })
  })

  afterAll(() => {
    void probe.server?.stop(true)
  })

  const THREE_PAGES =
    '<section style="page-break-after:always">Summary</section>' +
    '<section style="page-break-after:always">Detail</section>' +
    '<section>Appendix</section>'

  test('a 3-page A3 landscape PDF with a "Page n/3" footer on every page', async () => {
    const exit = await withRenderer(env(), (renderer) =>
      renderer.renderPdf(THREE_PAGES, {
        pageSize: 'A3',
        orientation: 'landscape',
        margins: { top: '20mm', bottom: '20mm' },
        footerHtml: `<div>Page ${PAGE_NUMBER_TOKEN}/${TOTAL_PAGES_TOKEN}</div>`,
      })
    )
    if (!Exit.isSuccess(exit)) throw new Error(String(exit.cause))
    const pdf = exit.value
    expect(pdf.pages).toBe(3)
    expect(pdf.size).toBe(pdf.bytes.length)
    const document = await getDocumentProxy(pdf.bytes)
    const [x0, y0, x1, y1] = (await document.getPage(1)).view
    expect((x1 ?? 0) - (x0 ?? 0)).toBeCloseTo(420 * PT_PER_MM, -1)
    expect((y1 ?? 0) - (y0 ?? 0)).toBeCloseTo(297 * PT_PER_MM, -1)
    const { text } = await extractText(document, { mergePages: false })
    text.forEach((page, i) => expect(page).toContain(`Page ${String(i + 1)}/3`))
  }, 60_000)

  test('a script never runs, and a remote stylesheet is requested only with allowRemoteAssets', async () => {
    const port = probe.server?.port ?? 0
    const html =
      `<link rel="stylesheet" href="http://127.0.0.1:${String(port)}/brand.css">` +
      '<p id="body">Static body text</p>' +
      "<script>document.getElementById('body').textContent = 'SCRIPT RAN'</script>"
    const blocked = await withRenderer(env(), (renderer) => renderer.renderPdf(html, {}))
    if (!Exit.isSuccess(blocked)) throw new Error(String(blocked.cause))
    const { text } = await extractText(await getDocumentProxy(blocked.value.bytes), {
      mergePages: true,
    })
    expect(text).toContain('Static body text')
    expect(text).not.toContain('SCRIPT RAN')
    expect(hits).toEqual([])

    // Positive control: the same page, remote assets allowed on a posture that
    // lets the guarded egress reach loopback — the engine fetches it once.
    const previous = process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND']
    process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND'] = '1'
    try {
      const allowed = await withRenderer(env(), (renderer) =>
        renderer.renderPdf(html, {}, { allowRemoteAssets: true })
      )
      expect(Exit.isSuccess(allowed)).toBe(true)
      expect(hits).toEqual(['/brand.css'])
    } finally {
      if (previous === undefined) delete process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND']
      else process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND'] = previous
    }
  }, 60_000)

  test('an image at exactly the declared viewport', async () => {
    const exit = await withRenderer(env(), (renderer) =>
      renderer.renderImage('<div style="width:800px;height:418px;background:#0f172a"></div>', {
        width: 800,
        height: 418,
      })
    )
    if (!Exit.isSuccess(exit)) throw new Error(String(exit.cause))
    const view = new DataView(exit.value.bytes.buffer, exit.value.bytes.byteOffset)
    expect([view.getUint32(16), view.getUint32(20)]).toEqual([800, 418])
    expect(exit.value.contentType).toBe('image/png')
  }, 60_000)

  test('limits: render_limit_exceeded names RENDERER_MAX_PAGES, render_timeout names RENDERER_TIMEOUT_MS', async () => {
    const pages = errorOf(
      await withRenderer(env({ RENDERER_MAX_PAGES: '2' }), (renderer) =>
        renderer.renderPdf(THREE_PAGES, {})
      )
    )
    expect(pages.message).toStartWith('render_limit_exceeded: ')
    expect(pages.message).toContain('RENDERER_MAX_PAGES')
    const slow = errorOf(
      await withRenderer(env({ RENDERER_TIMEOUT_MS: '1' }), (renderer) =>
        renderer.renderPdf(THREE_PAGES, {})
      )
    )
    expect(slow.message).toStartWith('render_timeout: ')
    expect(slow.message).toContain('RENDERER_TIMEOUT_MS')
  }, 60_000)
})

describe.skipIf(chromePath === undefined)('webview bounds (Playwright Chromium)', () => {
  test('a full-page image taller than the pixel limits is refused before the capture', async () => {
    const error = errorOf(
      await withRenderer(env(), (renderer) =>
        renderer.renderImage('<div style="height:40000px;background:#0f172a"></div>', {
          width: 800,
        })
      )
    )
    expect(error._tag).toBe('RenderLimitExceededError')
    expect(error.message).toContain('side limit')
  }, 60_000)

  // An image preload is requested while the page parses but does not hold its
  // load event, so the request the resolver never answers is still in flight
  // during the idle wait, which the deadline must reach. The page issues it
  // itself: the favicon Chrome asks for after the load is not guaranteed to
  // fall inside the quiet window, and every other request is refused at once so
  // only this one can hold the render.
  test('a request whose answer never comes still ends at the deadline', async () => {
    const started = Date.now()
    const html = '<link rel="preload" as="image" href="/never.png"><p>body</p>'
    const error = errorOf(
      await withRenderer(env({ RENDERER_TIMEOUT_MS: '1500' }), (renderer) =>
        renderer.renderPdf(
          html,
          {},
          {
            assetResolver: (url) =>
              new URL(url).pathname === '/never.png'
                ? new Promise(() => undefined)
                : Promise.resolve(undefined),
          }
        )
      )
    )
    expect(error._tag).toBe('RenderTimeoutError')
    expect(Date.now() - started).toBeLessThan(15_000)
  }, 30_000)

  test('a preconnect never opens a connection, even with remote assets allowed', async () => {
    const connections = { count: 0 }
    const server = createServer((socket) => {
      connections.count += 1
      socket.destroy()
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    const port = typeof address === 'object' && address !== null ? address.port : 0
    const previous = process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND']
    process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND'] = '1'
    try {
      const html =
        `<link rel="preconnect" href="http://127.0.0.1:${String(port)}">` +
        `<link rel="dns-prefetch" href="http://127.0.0.1:${String(port)}">` +
        '<p>body</p>'
      const exit = await withRenderer(env(), (renderer) =>
        renderer.renderPdf(html, {}, { allowRemoteAssets: true })
      )
      expect(Exit.isSuccess(exit)).toBe(true)
      await Bun.sleep(200)
      expect(connections.count).toBe(0)
    } finally {
      if (previous === undefined) delete process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND']
      else process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND'] = previous
      server.close()
    }
  }, 60_000)
})
