/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the island preload manifest.
 *
 * The mechanism itself is covered end-to-end by
 * `specs/ecoconception/default-render-page-weight.spec.ts` (every module a
 * two-island page loads eagerly is declared) and by
 * `specs/pages/data-components/data-form/file-upload-fields.spec.ts` (the form
 * that drops a file without its links). What those cannot reach is everything
 * BESIDE the happy path: a type the registry does not name, a chunk that fails
 * to read, a trace that rejects. Those branches decide whether a real
 * deployment degrades loudly or silently (ADR-059 D6), so they are unit-tested
 * against a synthetic bundle rather than left to a browser.
 */

import { describe, expect, test } from 'bun:test'
import {
  computeChunkPreloadManifest,
  islandPreloadResolver,
  toEmittedChunkPaths,
  type IslandChunkLookup,
  type IslandChunkReader,
} from './island-preload-manifest'

/** A synthetic emitted bundle: filename -> source text. */
const readerOver = (files: Readonly<Record<string, string>>): IslandChunkReader => ({
  list: async () => Object.keys(files),
  read: async (path) => {
    const source = files[path]
    if (source === undefined) throw new Error(`missing ${path}`)
    return source
  },
})

/** A registry lookup answering from a fixed type -> chunks table. */
const lookupOver =
  (table: Readonly<Record<string, readonly string[]>>): IslandChunkLookup =>
  async (type) =>
    table[type]

describe('toEmittedChunkPaths', () => {
  test('maps a build output list to root-relative js paths', () => {
    expect(
      toEmittedChunkPaths(
        [
          '/tmp/islands/island-entry.js',
          '/tmp/islands/chunks/crud-form-island-aaa11111.js',
          '/tmp/islands/island-entry.js.map',
          '/tmp/islands/chunks/styles.css',
        ],
        '/tmp/islands'
      )
    ).toEqual(['island-entry.js', 'chunks/crud-form-island-aaa11111.js'])
  })

  test('tolerates a root given with a trailing separator', () => {
    expect(toEmittedChunkPaths(['/tmp/islands/a.js'], '/tmp/islands/')).toEqual(['a.js'])
  })

  test('leaves a path outside the root alone rather than emitting a bad relative path', () => {
    // A defensive branch: `Bun.build` always writes under `outdir`, so an
    // outside path means an assumption broke. Returning it unchanged makes that
    // visible as an unresolvable chunk rather than as a silently wrong prefix.
    expect(toEmittedChunkPaths(['/elsewhere/a.js'], '/tmp/islands')).toEqual(['/elsewhere/a.js'])
  })
})

describe('islandPreloadResolver', () => {
  const BUNDLE = readerOver({
    'island-entry.js': 'import "./react-abc123.js";',
    'react-abc123.js': '/* react-dom */',
    'chunks/menu-island-aaa11111.js': 'import "./base-ui-bbb22222.js";import "../react-abc123.js";',
    'chunks/base-ui-bbb22222.js': 'import "./floating-ccc33333.js";',
    'chunks/floating-ccc33333.js': '/* floating-ui */',
    'chunks/nav-menu-island-ddd44444.js': 'import "./base-ui-bbb22222.js";',
    'chunks/table-island-eee55555.js': 'import "./grid-fff66666.js";',
    'chunks/grid-fff66666.js': '/* grid */',
  })
  const TYPES = lookupOver({
    'dropdown-menu': ['chunks/menu-island-aaa11111.js'],
    'navigation-menu': ['chunks/nav-menu-island-ddd44444.js'],
    'data-table': ['chunks/table-island-eee55555.js'],
  })

  test("declares the entry's closure first, then each rendered island's own chunk", async () => {
    // Only the island's own chunk: declaring its whole sub-graph would take the
    // six HTTP/1.1 connections ahead of everything the body names, so Base UI
    // and floating-ui arrive through the chunk's own imports.
    const resolve = islandPreloadResolver(BUNDLE, 'island-entry.js', TYPES)

    expect(await resolve(['dropdown-menu', 'navigation-menu'])).toEqual([
      'react-abc123.js',
      'chunks/menu-island-aaa11111.js',
      'chunks/nav-menu-island-ddd44444.js',
    ])
  })

  test('declares a form island with its whole static sub-graph, the race it must win', async () => {
    const resolve = islandPreloadResolver(
      readerOver({
        'island-entry.js': 'import "./react-abc123.js";',
        'react-abc123.js': '/* react-dom */',
        'crud-form-island-aaa11111.js':
          'import "./hook-form-bbb22222.js";import "./react-abc123.js";',
        'hook-form-bbb22222.js': 'import "./fields-ccc33333.js";',
        'fields-ccc33333.js': '/* field renderers */',
      }),
      'island-entry.js',
      lookupOver({ 'crud-form': ['crud-form-island-aaa11111.js'] })
    )

    expect(await resolve(['crud-form'])).toEqual([
      'react-abc123.js',
      'crud-form-island-aaa11111.js',
      'fields-ccc33333.js',
      'hook-form-bbb22222.js',
    ])
  })

  test('never declares the entry itself, nor an island type the page does not render', async () => {
    // The page loads the entry by its own `<script>`, under a hashed name that is
    // not its file name in a prebuilt bundle; and the data table is not on it.
    const resolve = islandPreloadResolver(BUNDLE, 'island-entry.js', TYPES)
    const hrefs = await resolve(['navigation-menu'])

    expect(hrefs).not.toContain('island-entry.js')
    expect(hrefs.filter((path) => path.includes('table') || path.includes('grid'))).toEqual([])
  })

  test("a page mounting no traceable island still declares the entry's closure", async () => {
    const resolve = islandPreloadResolver(BUNDLE, 'island-entry.js', TYPES)

    expect(await resolve([])).toEqual(['react-abc123.js'])
    expect(await resolve(['not-an-island'])).toEqual(['react-abc123.js'])
  })

  test('does NOT follow dynamic imports — they are the split point being protected', async () => {
    const resolve = islandPreloadResolver(
      readerOver({
        'island-entry.js': '/* entry */',
        'crud-form-island-aaa11111.js': 'const load = () => import("./tiptap-eee55555.js");',
        'tiptap-eee55555.js': '/* 400 KB of editor */',
      }),
      'island-entry.js',
      lookupOver({ 'crud-form': ['crud-form-island-aaa11111.js'] })
    )

    expect(await resolve(['crud-form'])).toEqual(['crud-form-island-aaa11111.js'])
  })

  test('walks each chunk once for the life of the bundle', async () => {
    const reads: string[] = []
    const resolve = islandPreloadResolver(
      {
        list: BUNDLE.list,
        read: async (path) => {
          reads.push(path)
          return BUNDLE.read(path)
        },
      },
      'island-entry.js',
      TYPES
    )
    await resolve(['dropdown-menu'])
    const first = reads.length
    await resolve(['dropdown-menu'])

    expect(reads.length).toBe(first)
  })

  test('an unreadable chunk truncates its own branch instead of aborting the page', async () => {
    const resolve = islandPreloadResolver(
      {
        list: async () => ['island-entry.js', 'menu-island-aaa11111.js'],
        read: async (path) => {
          if (path === 'menu-island-aaa11111.js') throw new Error('unreadable')
          return '/* fine */'
        },
      },
      'island-entry.js',
      lookupOver({ 'dropdown-menu': ['menu-island-aaa11111.js'] })
    )

    // Still WORTH preloading — the failure was reading it here, not serving it.
    expect(await resolve(['dropdown-menu'])).toEqual(['menu-island-aaa11111.js'])
  })

  test('a trace that fails answers no links rather than rejecting (ADR-059 D6)', async () => {
    // The failure is open: the page declares nothing and its islands load
    // through their own `import()`, the waterfall back but every island mounted.
    const resolve = islandPreloadResolver(BUNDLE, 'island-entry.js', async () => {
      throw new Error('registry unreadable')
    })

    expect(await resolve(['dropdown-menu'])).toEqual([])
  })
})

describe('computeChunkPreloadManifest', () => {
  const NAMES = { core: 'client-core-runtime' }

  test("maps a named chunk to its static closure minus the entry's own", async () => {
    const manifest = await computeChunkPreloadManifest(
      readerOver({
        'client.js': 'import "./shared-abc123.js";',
        'shared-abc123.js': '/* fetched by the entry regardless */',
        'chunks/client-core-runtime-aaa11111.js':
          'import "../shared-abc123.js";import "./dep-b.js";',
        'chunks/dep-b.js': '/* dep */',
      }),
      'client.js',
      NAMES,
      'CLIENT'
    )

    expect(manifest['core']).toEqual(['chunks/client-core-runtime-aaa11111.js', 'chunks/dep-b.js'])
  })

  test('omits a name that resolves to no chunk, or to two, rather than guessing', async () => {
    const none = await computeChunkPreloadManifest(
      readerOver({ 'client.js': '/* entry */' }),
      'client.js',
      NAMES,
      'CLIENT'
    )
    const two = await computeChunkPreloadManifest(
      readerOver({
        'client.js': '/* entry */',
        'client-core-runtime-aaa11111.js': '/* one */',
        'chunks/client-core-runtime-bbb22222.js': '/* two */',
      }),
      'client.js',
      NAMES,
      'CLIENT'
    )

    expect(none['core']).toBeUndefined()
    expect(two['core']).toBeUndefined()
  })
})
