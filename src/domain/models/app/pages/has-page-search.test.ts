/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { hasPageSearchComponent } from './has-page-search'
import type { App } from '@/domain/models/app'

/** Build a minimal App carrying the given pages and shared components. */
const makeApp = (pages: readonly unknown[], components?: readonly unknown[]): App =>
  ({ name: 'Test', pages, ...(components ? { components } : {}) }) as unknown as App

describe('hasPageSearchComponent', () => {
  test('returns false when the app has no pages', () => {
    expect(hasPageSearchComponent(makeApp([]))).toBe(false)
  })

  test('returns false when a page omits `components` entirely', () => {
    // `sovrium start` calls this predicate on the RAW, pre-validation config
    // (`start.ts` casts `AppEncoded` with `as any`), so a page missing its
    // required `components` key arrives here as `undefined`. Without the `??
    // []` guard the predicate would throw a `TypeError` instead of letting the
    // schema validator report the real, precise `Missing key at
    // ["pages"][0]["components"]` that `sovrium validate` already produces for
    // the same file.
    expect(hasPageSearchComponent(makeApp([{ path: '/' }]))).toBe(false)
  })

  test('returns false when no page contains a page-scoped search-input component', () => {
    const app = makeApp([{ path: '/', components: [{ type: 'text', content: 'hi' }] }])
    expect(hasPageSearchComponent(app)).toBe(false)
  })

  test('detects a top-level page-scoped search-input component', () => {
    const app = makeApp([{ path: '/', components: [{ type: 'search-input', scope: 'page' }] }])
    expect(hasPageSearchComponent(app)).toBe(true)
  })

  test('detects a page-scoped search-input a placement passes into a named slot', () => {
    const app = makeApp(
      [
        {
          path: '/',
          components: [
            { component: 'shell', slots: { tools: [{ type: 'search-input', scope: 'page' }] } },
          ],
        },
      ],
      [{ name: 'shell', type: 'flex', children: '$slots.tools' }]
    )
    expect(hasPageSearchComponent(app)).toBe(true)
  })

  test('IGNORES a subscriber-scoped search-input, which needs no index', () => {
    // The predicate is not a type-name test: only the page scope of a
    // `search-input` reads a prebuilt index, so matching the type alone would
    // make every bound-filter input in the corpus build one at boot.
    const app = makeApp([
      { path: '/', components: [{ type: 'search-input', scope: 'subscribers' }] },
    ])
    expect(hasPageSearchComponent(app)).toBe(false)
  })

  test('IGNORES a subscriber-scoped input nested beside a page-scoped one elsewhere', () => {
    // Guards the inverse mistake: a walk that stopped at the first
    // `search-input` regardless of scope would answer `false` here.
    const app = makeApp([
      { path: '/a', components: [{ type: 'search-input', scope: 'subscribers' }] },
      { path: '/b', components: [{ type: 'search-input', scope: 'page' }] },
    ])
    expect(hasPageSearchComponent(app)).toBe(true)
  })

  test('detects a page-scoped search-input component nested in a container `children` tree', () => {
    const app = makeApp([
      {
        path: '/',
        components: [
          {
            type: 'section',
            children: [{ type: 'container', children: [{ type: 'search-input', scope: 'page' }] }],
          },
        ],
      },
    ])
    expect(hasPageSearchComponent(app)).toBe(true)
  })

  test('resolves a `$ref` to a shared page-scoped search-input component', () => {
    const app = makeApp(
      [{ path: '/', components: [{ $ref: 'searchBox' }] }],
      [{ name: 'searchBox', type: 'search-input', scope: 'page' }]
    )
    expect(hasPageSearchComponent(app)).toBe(true)
  })

  test('resolves a `component` reference whose subtree contains a page-scoped search-input', () => {
    const app = makeApp(
      [{ path: '/', components: [{ component: 'header' }] }],
      [{ name: 'header', type: 'section', children: [{ type: 'search-input', scope: 'page' }] }]
    )
    expect(hasPageSearchComponent(app)).toBe(true)
  })

  test('does not loop forever on a self-referential component cycle', () => {
    const app = makeApp(
      [{ path: '/', components: [{ $ref: 'loop' }] }],
      [{ name: 'loop', type: 'section', children: [{ $ref: 'loop' }] }]
    )
    // No page-scoped search-input anywhere in the cycle → false, and crucially it terminates.
    expect(hasPageSearchComponent(app)).toBe(false)
  })

  test('returns false for an unresolvable reference', () => {
    const app = makeApp([{ path: '/', components: [{ $ref: 'missing' }] }], [])
    expect(hasPageSearchComponent(app)).toBe(false)
  })

  test("detects a page-scoped search-input in a card's footer", () => {
    const footer = [{ type: 'container', children: [{ type: 'search-input', scope: 'page' }] }]
    const app = makeApp([{ path: '/', components: [{ type: 'card', footer }] }])
    expect(hasPageSearchComponent(app)).toBe(true)
  })
})
