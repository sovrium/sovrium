/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import {
  sameOriginFraming,
  securityHeaders,
  securityHeadersFor,
  withDesktopFrames,
} from './security-headers'

/**
 * Unit contract for the platform-wide security-headers middleware.
 *
 * Mounts `securityHeaders` on a bare Hono app and asserts the exact header
 * contract on a response. This locks the ENFORCED-structural-CSP posture: an
 * enforced `Content-Security-Policy` carrying only `frame-ancestors`,
 * `object-src`, `base-uri` and `form-action`; NO `default-src`/`script-src`/
 * `style-src` (so inline SSR keeps working); NO report-only header; and an
 * explicit `X-Frame-Options: DENY`. A report-only header, or
 * `script-src`/`style-src` in the enforced policy (which would break inline SSR
 * scripts), fails here.
 */
const buildResponse = async (): Promise<Response> => {
  const app = new Hono().use('*', securityHeaders).get('/', (c) => c.text('ok'))
  return app.request('/')
}

describe('securityHeaders middleware', () => {
  test('emits HSTS with a one-year max-age and includeSubDomains', async () => {
    const res = await buildResponse()
    const hsts = res.headers.get('strict-transport-security')
    expect(hsts).toContain('max-age=31536000')
    expect(hsts).toContain('includeSubDomains')
  })

  test('emits X-Content-Type-Options: nosniff', async () => {
    const res = await buildResponse()
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
  })

  test('emits X-Frame-Options: DENY (aligned with frame-ancestors none)', async () => {
    const res = await buildResponse()
    expect(res.headers.get('x-frame-options')).toBe('DENY')
  })

  test('emits Referrer-Policy: strict-origin-when-cross-origin', async () => {
    const res = await buildResponse()
    expect(res.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin')
  })

  test('keeps a route that sends no referrer at no-referrer', async () => {
    const res = await new Hono()
      .use('*', securityHeaders)
      .get('/', (c) => {
        c.header('Referrer-Policy', 'no-referrer')
        return c.text('ok')
      })
      .request('/')
    expect(res.headers.get('referrer-policy')).toBe('no-referrer')
  })

  test('does not let a route loosen the referrer policy', async () => {
    const res = await new Hono()
      .use('*', securityHeaders)
      .get('/', (c) => {
        c.header('Referrer-Policy', 'unsafe-url')
        return c.text('ok')
      })
      .request('/')
    expect(res.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin')
  })

  test('emits same-origin COOP and CORP', async () => {
    const res = await buildResponse()
    expect(res.headers.get('cross-origin-opener-policy')).toBe('same-origin')
    expect(res.headers.get('cross-origin-resource-policy')).toBe('same-origin')
  })

  test('emits Permissions-Policy denying powerful unused features', async () => {
    const res = await buildResponse()
    const pp = res.headers.get('permissions-policy')
    expect(pp).toContain('camera=()')
    expect(pp).toContain('microphone=()')
    expect(pp).toContain('geolocation=()')
    expect(pp).toContain('payment=()')
    expect(pp).toContain('usb=()')
  })

  describe('Content-Security-Policy (enforced, structural-only)', () => {
    test('emits an ENFORCED CSP with the four structural directives', async () => {
      const res = await buildResponse()
      const csp = res.headers.get('content-security-policy')
      expect(csp).toBeTruthy()
      expect(csp).toContain("frame-ancestors 'none'")
      expect(csp).toContain("object-src 'none'")
      expect(csp).toContain("base-uri 'self'")
      expect(csp).toContain("form-action 'self'")
    })

    test('the enforced CSP omits default-src/script-src/style-src (inline SSR must keep working)', async () => {
      const res = await buildResponse()
      const csp = res.headers.get('content-security-policy') ?? ''
      expect(csp).not.toContain('default-src')
      expect(csp).not.toContain('script-src')
      expect(csp).not.toContain('style-src')
    })

    test('no Content-Security-Policy-Report-Only header is shipped', async () => {
      const res = await buildResponse()
      expect(res.headers.get('content-security-policy-report-only')).toBeNull()
    })
  })

  describe('Permissions-Policy grants', () => {
    test('a route granting microphone=(self) gets it; every other feature stays denied', async () => {
      const app = new Hono()
        .use('*', securityHeaders)
        .get('/recorder', (c) => c.text('ok', 200, { 'Permissions-Policy': 'microphone=(self)' }))
      const pp = (await app.request('/recorder')).headers.get('permissions-policy')
      expect(pp).toContain('microphone=(self)')
      expect(pp).not.toContain('microphone=()')
      expect(pp).toContain('camera=()')
      expect(pp).toContain('geolocation=()')
    })

    test('a route cannot introduce a feature the structural policy does not name', async () => {
      const app = new Hono()
        .use('*', securityHeaders)
        .get('/x', (c) => c.text('ok', 200, { 'Permissions-Policy': 'fullscreen=(*)' }))
      const pp = (await app.request('/x')).headers.get('permissions-policy')
      expect(pp).not.toContain('fullscreen')
      expect(pp).toContain('microphone=()')
    })
  })
})

describe('securityHeadersFor with operator-named framing origins', () => {
  const LIST = ['https://editor.example.com', 'https://other.example:8443'] as const

  test('names the list in frame-ancestors and drops X-Frame-Options', async () => {
    const res = await new Hono()
      .use('*', securityHeadersFor(LIST))
      .get('/', (c) => c.text('ok'))
      .request('/')
    const csp = res.headers.get('content-security-policy') ?? ''
    expect(csp).toContain('frame-ancestors https://editor.example.com https://other.example:8443')
    expect(csp).toContain("object-src 'none'")
    expect(res.headers.get('x-frame-options')).toBeNull()
  })

  test("a self-framed path answers 'self' plus the list, without X-Frame-Options", async () => {
    const res = await new Hono()
      .use('*', securityHeadersFor(LIST))
      .use('*', sameOriginFraming(new Set(['/embed']), LIST))
      .get('/embed', (c) => c.text('ok'))
      .request('/embed')
    expect(res.headers.get('content-security-policy')).toContain(
      "frame-ancestors 'self' https://editor.example.com https://other.example:8443"
    )
    expect(res.headers.get('x-frame-options')).toBeNull()
  })

  test('a route that set its own stricter policy keeps it', async () => {
    const res = await new Hono()
      .use('*', securityHeadersFor(LIST))
      .get('/file', (c) => {
        c.header('Content-Security-Policy', "default-src 'none'")
        return c.text('bytes')
      })
      .request('/file')
    expect(res.headers.get('content-security-policy')).toBe("default-src 'none'")
  })
})

/** A route answering with `headers` of its own, behind the platform's security headers. */
const answerWith = (headers: Readonly<Record<string, string>>) =>
  new Hono()
    .use('*', securityHeaders)
    .get('/', (c) => c.text('ok', 200, headers))
    .request('/')

describe('a route that lets named sites frame it', () => {
  const answer = answerWith

  test('keeps its frame-ancestors list and drops the structural DENY', async () => {
    const res = await answer({
      'Content-Security-Policy': "frame-ancestors 'self' https://shop.example; object-src 'none'",
    })
    expect(res.headers.get('content-security-policy')).toContain(
      "frame-ancestors 'self' https://shop.example"
    )
    expect(res.headers.get('x-frame-options')).toBeNull()
  })

  test('a route CSP naming no frame-ancestors keeps DENY', async () => {
    const res = await answer({ 'Content-Security-Policy': "default-src 'none'" })
    expect(res.headers.get('x-frame-options')).toBe('DENY')
  })

  test('a route that says nothing keeps none, DENY and a same-origin CORP', async () => {
    const res = await answer({})
    expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'none'")
    expect(res.headers.get('x-frame-options')).toBe('DENY')
    expect(res.headers.get('cross-origin-resource-policy')).toBe('same-origin')
  })

  test('a route may answer a cross-origin CORP (the embedding launcher)', async () => {
    const res = await answer({ 'Cross-Origin-Resource-Policy': 'cross-origin' })
    expect(res.headers.get('cross-origin-resource-policy')).toBe('cross-origin')
  })
})

const DESKTOP_FRAMES = ["'self'", 'https://player.vimeo.com', 'https://www.openstreetmap.org']

describe('inside the desktop app, a page frames only what the app names', () => {
  test('the structural policy carries the frame list, and only under the desktop marker', async () => {
    const desktop = new Hono()
      .use('*', securityHeadersFor(undefined, DESKTOP_FRAMES))
      .get('/', (c) => c.text('ok'))
    const plain = new Hono().use('*', securityHeadersFor()).get('/', (c) => c.text('ok'))
    const desktopCsp = (await desktop.request('/')).headers.get('Content-Security-Policy') ?? ''
    const plainCsp = (await plain.request('/')).headers.get('Content-Security-Policy') ?? ''
    expect(desktopCsp).toContain(
      "frame-src 'self' https://player.vimeo.com https://www.openstreetmap.org"
    )
    expect(desktopCsp).toContain("frame-ancestors 'none'")
    expect(plainCsp).not.toContain('frame-src')
  })

  test("a route's own policy gains the frame list, merged", async () => {
    const app = new Hono()
      .use('*', securityHeadersFor(undefined, DESKTOP_FRAMES))
      .get('/framed', (c) =>
        c.text('ok', 200, {
          'Content-Security-Policy': "frame-ancestors 'self'; object-src 'none'",
        })
      )
    expect((await app.request('/framed')).headers.get('Content-Security-Policy')).toBe(
      "frame-ancestors 'self'; object-src 'none'; frame-src 'self' https://player.vimeo.com https://www.openstreetmap.org"
    )
  })

  test('a policy that already says what it frames, or falls back to default-src, is kept', () => {
    expect(withDesktopFrames("default-src 'none'", DESKTOP_FRAMES)).toBe("default-src 'none'")
    expect(withDesktopFrames("frame-src 'self' https://player.example", DESKTOP_FRAMES)).toBe(
      "frame-src 'self' https://player.example"
    )
  })

  test('a policy naming child-src, or its frame directives in another letter case, is kept', () => {
    for (const policy of [
      "child-src 'none'",
      "object-src 'none'; child-src 'self'",
      "FRAME-SRC 'none'",
      "Default-Src 'none'",
      "object-src 'none';Child-Src 'none';",
    ]) {
      expect(withDesktopFrames(policy, DESKTOP_FRAMES)).toBe(policy)
    }
  })

  test('a directive whose name only starts like a frame directive does not stop the merge', () => {
    expect(withDesktopFrames("frame-ancestors 'self'", DESKTOP_FRAMES)).toBe(
      "frame-ancestors 'self'; frame-src 'self' https://player.vimeo.com https://www.openstreetmap.org"
    )
  })
})
