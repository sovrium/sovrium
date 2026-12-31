/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { prebuildSearchIndex } from '@/application/use-cases/server/prebuild-search-index'
import type { App } from '@/domain/models/app'

/**
 * The activation gate, and only the gate.
 *
 * This is worth a unit test in a codebase that otherwise leaves application
 * use-cases to E2E (ADR-010) because of what the gate guards. The indexer is
 * part of `startServer`'s boot sequence, so it runs on EVERY server boot — the
 * CLI's, the `--watch` reload's, and every in-process E2E fixture server. A
 * gate that stopped short-circuiting would put a full `generateStatic` render,
 * CSS compilation included, in front of every one of them, for the overwhelming
 * majority of configs that declare no page-scoped search component at all. That
 * is a performance cliff no E2E assertion would catch: every spec would still
 * pass, just slower.
 *
 * The positive path is deliberately NOT unit-tested here. It needs the four
 * live static-build services and writes real HTML, which is an E2E concern —
 * `specs/pages/public-search/` owns it.
 */
describe('prebuildSearchIndex — activation gate', () => {
  /**
   * The closed branch is `Effect.succeed(false)`, which touches none of the
   * four services in the declared requirement set. The cast says exactly that:
   * nothing is provided because nothing is reached.
   */
  const runClosedGate = (app: App, publicDir: string): Promise<boolean> =>
    Effect.runPromise(prebuildSearchIndex({}, app, publicDir) as unknown as Effect.Effect<boolean>)

  const appWithoutSearch = {
    name: 'no-search',
    pages: [
      {
        name: 'home',
        path: '/',
        components: [{ type: 'text', content: 'hello' }],
      },
    ],
  } as unknown as App

  test('returns false when no page declares a page-scoped search-input component', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sovrium-gate-'))
    try {
      expect(await runClosedGate(appWithoutSearch, dir)).toBe(false)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('writes nothing into publicDir when the gate is closed', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sovrium-gate-'))
    try {
      await runClosedGate(appWithoutSearch, dir)
      // Not just "no sovrium-search/" — NOTHING. A closed gate must not run
      // the static pipeline at all, and the pipeline's first act is to write.
      expect(await readdir(dir)).toEqual([])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  /**
   * POSITIVE CONTROL, and the reason the three assertions above are not
   * vacuous. `appWithoutSearch` reaches the predicate through an
   * `as unknown as App` cast; if that cast produced a shape the traversal
   * could not read, the gate would answer `false` for every input and all
   * three tests would pass while testing nothing.
   *
   * So: the same shape, plus a page-scoped `search-input`, must take the OTHER
   * branch. It is asserted by rejection rather than by a return value —
   * `Effect.runPromise` is handed no services, so the moment the open branch
   * actually reaches `generateStatic` it fails on the missing `ServerFactory`.
   * A resolved promise here would mean the gate never opened.
   */
  test('opens the gate when a page DOES declare a page-scoped search-input component', async () => {
    const withSearch = {
      ...appWithoutSearch,
      pages: [
        {
          name: 'home',
          path: '/',
          components: [{ type: 'search-input', scope: 'page' }],
        },
      ],
    } as unknown as App

    const dir = await mkdtemp(join(tmpdir(), 'sovrium-gate-'))
    try {
      await expect(runClosedGate(withSearch, dir)).rejects.toThrow()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('does not allocate a temp static directory when the gate is closed', async () => {
    const before = (await readdir(tmpdir())).filter((n) => n.startsWith('sovrium-search-')).length
    const dir = await mkdtemp(join(tmpdir(), 'sovrium-gate-'))
    try {
      await runClosedGate(appWithoutSearch, dir)
      const after = (await readdir(tmpdir())).filter((n) => n.startsWith('sovrium-search-')).length
      // `sovrium-gate-` is deliberately a different prefix from the
      // `sovrium-search-` one `acquireUseRelease` allocates, so this counts
      // only the indexer's own scratch dirs and not the fixture's.
      expect(after).toBe(before)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
