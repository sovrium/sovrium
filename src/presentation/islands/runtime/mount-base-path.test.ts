/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, describe, expect, test } from 'bun:test'
import { isWithinMount, resolveMountBasePath } from './mount-base-path'

/**
 * A stand-in for the browser `document`, carrying the one shell root this
 * module reads: the element whose `data-admin-base-path` names the base the
 * document was served at. `undefined` serves a document with no such root.
 */
const serveAt = (basePath: string | undefined): void => {
  const host =
    basePath === undefined
      ? null
      : { getAttribute: (name: string) => (name === 'data-admin-base-path' ? basePath : null) }
  Object.assign(globalThis, { document: { querySelector: () => host } })
}

/** The pathname a browser reads off a link, as the SPA interceptor hands it. */
const pathOf = (href: string): string => new URL(href, 'https://harbour.example').pathname

const originalDocument = (globalThis as { document?: unknown }).document

afterEach(() => {
  Object.assign(globalThis, { document: originalDocument })
})

describe('isWithinMount', () => {
  test('under the /_admin mount, the mount root and every path below it are inside', () => {
    serveAt('/_admin')
    expect(resolveMountBasePath()).toBe('/_admin')
    expect(isWithinMount('/_admin')).toBe(true)
    expect(isWithinMount('/_admin/records/contacts')).toBe(true)
  })

  test('under the /_admin mount, an app path and a path merely starting with the same letters are outside', () => {
    serveAt('/_admin')
    expect(isWithinMount('/')).toBe(false)
    expect(isWithinMount('/fleet')).toBe(false)
    expect(isWithinMount('/_administration')).toBe(false)
  })

  test('a document carrying no base path is read as the /_admin mount', () => {
    serveAt(undefined)
    expect(isWithinMount('/_admin/tables')).toBe(true)
    expect(isWithinMount('/tables')).toBe(false)
  })

  // The standalone console preview serves the console at the root, so every
  // same-origin path is inside its mount.
  test('at the root base path, the root and every path below it are inside', () => {
    serveAt('/')
    expect(resolveMountBasePath()).toBe('/')
    expect(isWithinMount('/')).toBe(true)
    expect(isWithinMount('/records/contacts')).toBe(true)
    expect(isWithinMount('/design-system/brand')).toBe(true)
  })

  test('an empty base path is read as the /_admin mount, never as the root', () => {
    serveAt('')
    expect(resolveMountBasePath()).toBe('/_admin')
    expect(isWithinMount('/_admin/')).toBe(true)
    expect(isWithinMount('/fleet')).toBe(false)
  })

  test('the mount root written with a trailing slash is inside it', () => {
    serveAt('/_admin')
    expect(isWithinMount('/_admin/')).toBe(true)
  })

  // Callers pass a URL's pathname, which never holds the query or the hash.
  test("a link's query and hash do not move it in or out of the mount", () => {
    serveAt('/_admin')
    expect(isWithinMount(pathOf('/_admin?tab=closed#row-4'))).toBe(true)
    expect(isWithinMount(pathOf('/_admin/records/contacts?page=2'))).toBe(true)
    expect(isWithinMount(pathOf('/fleet?next=/_admin#/_admin'))).toBe(false)
    serveAt('/')
    expect(isWithinMount(pathOf('/?tab=closed#top'))).toBe(true)
  })
})
