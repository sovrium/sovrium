/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import { respondWithSurface } from './mounted-surface-answer'

const SURFACE =
  '<html><head><title>Run</title></head><body><nav>Console</nav><main id="admin-surface-content"><p>Region</p></main></body></html>'

/** A console route answering the drawn surface with `options`. */
const consoleAnswering = (options: Parameters<typeof respondWithSurface>[2]) =>
  new Hono().get('/_admin/runs/1', (c) => respondWithSurface(c, SURFACE, options))

describe('respondWithSurface', () => {
  test('a console page whose own read failed answers 503, kept by no cache, with no ETag', async () => {
    const res = await consoleAnswering({ status: 200, readFailed: true }).request('/_admin/runs/1')
    expect(res.status).toBe(503)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(res.headers.get('etag')).toBeNull()
    expect(await res.text()).toContain('Console')
  })

  test('its content-only partial is a 503 too, so the navigation loads it in full', async () => {
    const res = await consoleAnswering({ status: 200, readFailed: true }).request(
      '/_admin/runs/1?_partial=1'
    )
    expect(res.status).toBe(503)
    expect(res.headers.get('cache-control')).toBe('no-store')
  })

  test('a page with nothing failed keeps the console answer, its 404 included', async () => {
    const ok = await consoleAnswering({ status: 200 }).request('/_admin/runs/1')
    expect(ok.status).toBe(200)
    expect(ok.headers.get('cache-control')).toBe('private, no-cache')
    const missing = await consoleAnswering({ status: 404 }).request('/_admin/runs/1')
    expect(missing.status).toBe(404)
  })
})
