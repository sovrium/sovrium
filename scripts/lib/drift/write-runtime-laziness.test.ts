/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, test } from 'bun:test'
import {
  checkWriteRuntimeBuild,
  checkWriteRuntimeImporters,
  reachOf,
  resolveModule,
  WRITE_RUNTIME_IMPORTERS,
} from './write-runtime-laziness'

const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url))
const ISLAND = 'src/presentation/islands/kanban/persist-drop.ts'
const keyOf = (name: string): string => name.replace(/-[a-z0-9]{8}\.js$/, '')

describe('resolveModule', () => {
  test('a relative and an alias specifier land on the same module', () => {
    expect(resolveModule(ISLAND, '../runtime/apply-write')).toBe(
      'src/presentation/islands/runtime/apply-write'
    )
    expect(resolveModule(ISLAND, '@/presentation/islands/runtime/apply-write.ts')).toBe(
      'src/presentation/islands/runtime/apply-write'
    )
    expect(resolveModule(ISLAND, 'react')).toBeUndefined()
  })
})

describe('reachOf', () => {
  test('a static value import is caught, an import type is not', () => {
    const reach = reachOf(
      ISLAND,
      [
        `import { beginWrite } from '../runtime/apply-write'`,
        `import type { Receipt } from '../runtime/apply-write-refresh'`,
        `export { applyWrite } from '@/presentation/islands/runtime/apply-write-refresh'`,
      ].join('\n')
    )
    expect(reach.staticValue).toEqual([
      '../runtime/apply-write',
      '@/presentation/islands/runtime/apply-write-refresh',
    ])
    expect(reach.dynamic).toEqual([])
  })

  test('a dynamic import is caught; the light words module is not the runtime', () => {
    const reach = reachOf(
      ISLAND,
      [
        `import { answerOf } from '../runtime/apply-write-words'`,
        `const { beginWrite } = await import('../runtime/apply-write')`,
      ].join('\n')
    )
    expect(reach).toEqual({ staticValue: [], dynamic: ['../runtime/apply-write'] })
  })

  test('a multi-line import list is still one static import', () => {
    const reach = reachOf(
      ISLAND,
      `import {\n  beginWrite,\n  authorWords,\n} from '../runtime/apply-write'`
    )
    expect(reach.staticValue).toEqual(['../runtime/apply-write'])
  })
})

describe('checkWriteRuntimeImporters, on this tree', () => {
  test('no static importer, no unlisted importer, no stale row', () => {
    expect(checkWriteRuntimeImporters(REPO_ROOT)).toEqual([])
  })

  test('the allowlist is not empty, so the stale check floors the walk', () => {
    expect(Object.keys(WRITE_RUNTIME_IMPORTERS).length).toBeGreaterThanOrEqual(5)
  })
})

describe('checkWriteRuntimeBuild', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sovrium-write-runtime-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))
  const file = (name: string, text: string): string => {
    const path = join(dir, name)
    writeFileSync(path, text)
    return path
  }
  const applyWrite = file('apply-write-aaaaaaaa.js', 'export{}')
  const refresh = file('apply-write-refresh-bbbbbbbb.js', 'export{}')
  const remote = file('apply-write-remote-eeeeeeee.js', 'export{}')
  const entry = file(
    'island-entry.js',
    '__chunks(import.meta.url,["./apply-write-aaaaaaaa.js"]);import("./kpi-island-cccccccc.js")'
  )
  const shared = file('island-client-dddddddd.js', 'import("./apply-write-refresh-bbbbbbbb.js")')
  const kpi = file('kpi-island-cccccccc.js', 'export{}')

  test('roots reached only by import() pass', () => {
    expect(
      checkWriteRuntimeBuild({
        eager: new Set([entry]),
        lazyRoots: new Set([kpi, applyWrite, refresh, remote]),
        closureOf: (root) => new Set([root, ...(root === kpi ? [shared] : [])]),
        keyOf,
      })
    ).toEqual([])
  })

  test('a root missing, eager, inside a mount, or named by an eager chunk fails', () => {
    const failures = checkWriteRuntimeBuild({
      eager: new Set([entry, shared, refresh]),
      lazyRoots: new Set([kpi, refresh]),
      closureOf: (root) => new Set([root, refresh]),
      keyOf,
    })
    expect(failures.map((f) => f.split(' ').slice(0, 4).join(' '))).toEqual([
      'WRITE RUNTIME ROOT `apply-write`',
      'WRITE RUNTIME ROOT `apply-write-remote`',
      'WRITE RUNTIME `apply-write-refresh-bbbbbbbb.js` IS',
      'WRITE RUNTIME `apply-write-refresh-bbbbbbbb.js` IS',
      'EAGER CHUNK `island-client-dddddddd.js` NAMES',
    ])
  })
})
