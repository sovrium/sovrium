/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { islandTypesRenderedIn, withIslandPreloadLinks } from './island-preload-head'

const DOC =
  '<!DOCTYPE html><html><head><title>t</title></head><body>' +
  '<nav data-island="navigation-menu" data-island-props="{}"></nav>' +
  '<div data-component-type="kpi" data-island="kpi" data-island-drawn=""></div>' +
  '<section data-island="ai-chat"></section>' +
  '<div data-island-deferred="command"></div>' +
  '<div data-island="dropdown-menu"></div><div data-island="dropdown-menu"></div>' +
  '</body></html>'

describe('islandTypesRenderedIn', () => {
  test('names each island the page starts with, once, and none that waits', () => {
    // The drawn KPI waits to be seen, the quiet chat to be used, the palette to be
    // opened: preloading any of them would fetch the code the wait spares.
    expect(islandTypesRenderedIn(DOC)).toEqual(['navigation-menu', 'dropdown-menu'])
  })
  test('leaves out a host the server marked as started by use', () => {
    // A breadcrumb's menu of hidden crumbs starts when the reader reaches for it.
    const html = '<div data-island="tooltip" data-island-wait="use" data-island-props="{}"></div>'
    expect(islandTypesRenderedIn(html)).toEqual([])
  })
})

/** A preload request for a page whose config mounts a form island. */
const request = (resolve: (types: readonly string[]) => Promise<readonly string[]>) => ({
  types: ['crud-form'],
  resolve,
})

describe('withIslandPreloadLinks', () => {
  test('declares the resolved modules at the end of the head', async () => {
    const asked: string[][] = []
    const html = await withIslandPreloadLinks(
      DOC,
      request(async (types) => {
        asked.push([...types])
        return ['chunks/shared-1.js', 'chunks/menu-island-2.js']
      })
    )

    expect(asked).toEqual([['crud-form', 'navigation-menu', 'dropdown-menu']])
    expect(html).toContain(
      '<link rel="modulepreload" href="/assets/islands/chunks/shared-1.js"/>' +
        '<link rel="modulepreload" href="/assets/islands/chunks/menu-island-2.js"/></head>'
    )
  })

  test('does not repeat an href the head already declares', async () => {
    const declared = DOC.replace(
      '</head>',
      '<link rel="modulepreload" href="/assets/islands/chunks/shared-1.js"/></head>'
    )
    const html = await withIslandPreloadLinks(
      declared,
      request(async () => ['chunks/shared-1.js'])
    )

    expect(html.match(/chunks\/shared-1\.js/g)).toHaveLength(1)
  })

  test('answers the document unchanged when there is no request, no head, or a failure', async () => {
    // ADR-059 D6: never a broken head; the islands still load through their own import().
    const failing = request(async () => {
      throw new Error('manifest unreadable')
    })

    expect(await withIslandPreloadLinks(DOC, undefined)).toBe(DOC)
    expect(await withIslandPreloadLinks('<body></body>', failing)).toBe('<body></body>')
    expect(await withIslandPreloadLinks(DOC, failing)).toBe(DOC)
  })
})
