/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, test } from 'bun:test'

const codeOf = (text: string): string =>
  text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1')

/**
 * The census: an API route that prints this instance's address takes it from
 * `resolveRequestBaseUrl`, never from the URL of the request in hand.
 *
 * Behind a TLS-terminating proxy the request the server sees is the INTERNAL
 * one (`http://127.0.0.1:<port>`), so an origin read off `c.req.url` names an
 * address no outside caller can reach, and a browser on an https page blocks
 * it. The resolver honours `BASE_URL`, then the forwarding headers of a
 * DECLARED proxy, then the `Host` the request was sent to.
 */
describe('the request-origin census', () => {
  const API = join(import.meta.dir, '..')
  const RESOLVER = 'runtime/request-origin.ts'

  /** Files that still read the request URL's origin, each with why. */
  const KNOWN_READERS: Readonly<Record<string, string>> = {
    'auth/scim-resources.ts':
      'SCIM resource locations: BASE_URL first, the request URL as the fallback; not a signed link',
  }

  /** `new URL(c.req.url).origin`, `new URL(ctx.req.raw.url).origin`, spacing aside. */
  const REQUEST_URL_ORIGIN = /new\s+URL\(\s*\w+\.req(?:\.raw)?\.url\s*\)\s*\.origin\b/

  const sourceFiles = (dir: string): readonly string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) return sourceFiles(path)
      return /\.tsx?$/.test(entry.name) &&
        !/\.test\.tsx?$/.test(entry.name) &&
        !entry.name.endsWith('.generated.ts')
        ? [path]
        : []
    })

  const files = sourceFiles(API).map((path) => ({
    path: relative(API, path),
    code: codeOf(readFileSync(path, 'utf8')),
  }))

  test('the tree is read', () => {
    expect(files.length).toBeGreaterThan(200)
    expect(files.some((file) => file.path === RESOLVER)).toBe(true)
  })

  test('the pattern recognises the shapes it bans', () => {
    expect(REQUEST_URL_ORIGIN.test('origin: new URL(c.req.url).origin,')).toBe(true)
    expect(REQUEST_URL_ORIGIN.test('new URL( ctx.req.raw.url ).origin')).toBe(true)
    expect(REQUEST_URL_ORIGIN.test('origin: resolveRequestBaseUrl(c),')).toBe(false)
  })

  test('no API source file reads its origin off the request URL', () => {
    const offenders = files
      .filter(
        (file) =>
          file.path !== RESOLVER &&
          KNOWN_READERS[file.path] === undefined &&
          REQUEST_URL_ORIGIN.test(file.code)
      )
      .map((file) => file.path)
    expect(offenders).toEqual([])
  })

  test('every known reader still reads it, so the list never outlives its entries', () => {
    const stale = Object.keys(KNOWN_READERS).filter(
      (path) => !files.some((file) => file.path === path && REQUEST_URL_ORIGIN.test(file.code))
    )
    expect(stale).toEqual([])
  })
})
