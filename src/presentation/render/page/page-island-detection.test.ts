/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { resolveIslandAssets, type IslandBuilder } from './page-document-assembly'
import { hasIslandComponents } from './page-island-detection'
import type { Components } from '@/domain/models/app/components'
import type { Page } from '@/domain/models/app/pages'

/**
 * Whether a page mounts islands is decided twice — once to BUILD the bundle,
 * once to INJECT its script tag — and both answers must agree: a bundle with no
 * script leaves a dead skeleton, a script with no bundle 404s. An island placed
 * in a slot (a card's `footer`) or handed to a template through its reference is
 * drawn on the page like any child, so both answers must see it.
 */

const builder: IslandBuilder = {
  buildIslands: async () => ({ entryFile: 'islands-entry.js', preloadsFor: async () => [] }),
}

const pageOf = (components: readonly unknown[]): Page =>
  ({ name: 'home', path: '/', components }) as unknown as Page

const islandIn = async (page: Page, templates?: Components) => ({
  script: hasIslandComponents(page, templates),
  bundle: (await resolveIslandAssets(page, templates, builder)).entryFile !== undefined,
})

const tabs = { type: 'tabs', items: [] }

describe('island detection reaches components placed beside children', () => {
  test('an island in a card footer is built and injected', async () => {
    const page = pageOf([{ type: 'card', footer: [tabs] }])
    expect(await islandIn(page)).toEqual({ script: true, bundle: true })
  })

  test('an island in a single-component slot (a card action) is built and injected', async () => {
    const page = pageOf([{ type: 'card', action: tabs }])
    expect(await islandIn(page)).toEqual({ script: true, bundle: true })
  })

  test('an island a reference places into its template is built and injected', async () => {
    const templates = [
      { name: 'shell', type: 'container', children: '$children' },
    ] as unknown as Components
    const page = pageOf([{ component: 'shell', children: [tabs] }])
    expect(await islandIn(page, templates)).toEqual({ script: true, bundle: true })
  })

  test('an island in a named slot of a reference is built and injected', async () => {
    const page = pageOf([{ $ref: 'shell', slots: { aside: [tabs] } }])
    expect(await islandIn(page)).toEqual({ script: true, bundle: true })
  })

  test('a page with no island anywhere builds and injects nothing', async () => {
    const page = pageOf([{ type: 'card', footer: [{ type: 'text', content: 'x' }] }])
    expect(await islandIn(page)).toEqual({ script: false, bundle: false })
  })
})
