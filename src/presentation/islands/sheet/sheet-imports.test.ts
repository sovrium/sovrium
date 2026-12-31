/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { describe, expect, test } from 'bun:test'

const SOURCE = resolve(import.meta.dir, '../../..')
const ISLAND = import.meta.dir
const FORMULA = join(SOURCE, 'domain/models/app/tables/formula')
const ADVANCED = join(SOURCE, 'domain/models/app/tables/fields/field-types/advanced')

/** The file a specifier names, from `from`; `undefined` for a package. */
const resolveSpecifier = (specifier: string, from: string): string | undefined => {
  const base = specifier.startsWith('@/')
    ? join(SOURCE, specifier.slice(2))
    : specifier.startsWith('.')
      ? resolve(dirname(from), specifier)
      : undefined
  if (base === undefined) return undefined
  return [`${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), base].find(
    (candidate) => existsSync(candidate) && !candidate.endsWith('/')
  )
}

const LOADERS = { '.ts': 'ts', '.tsx': 'tsx' } as const

/** The modules a file loads at run time: type-only imports are not loaded. */
const runtimeImportsOf = (file: string, staticOnly = false): readonly string[] => {
  const loader = file.endsWith('.tsx') ? LOADERS['.tsx'] : LOADERS['.ts']
  const transpiler = new Bun.Transpiler({ loader })
  return transpiler
    .scanImports(readFileSync(file, 'utf8'))
    .filter(({ kind }) => !staticOnly || kind !== 'dynamic-import')
    .flatMap(({ path }) => resolveSpecifier(path, file) ?? [])
}

/** Every module the island loads when it mounts: its static imports, transitively. */
const mountClosure = (): ReadonlySet<string> => {
  const seen = new Set<string>()
  const queue = [join(ISLAND, 'sheet-island.tsx')]
  while (queue.length > 0) {
    const file = queue.pop()!
    if (seen.has(file) || !/\.tsx?$/.test(file)) continue
    seen.add(file)
    queue.push(...runtimeImportsOf(file, true))
  }
  return seen
}

/** Every module the island's own files load, transitively. */
const islandClosure = (): ReadonlySet<string> => {
  const roots = readdirSync(ISLAND)
    .filter((name) => /\.tsx?$/.test(name) && !name.includes('.test.'))
    .map((name) => join(ISLAND, name))
  const seen = new Set<string>()
  const queue = [...roots]
  while (queue.length > 0) {
    const file = queue.pop()!
    if (seen.has(file) || !/\.tsx?$/.test(file)) continue
    seen.add(file)
    queue.push(...runtimeImportsOf(file))
  }
  return seen
}

describe('what the sheet island loads', () => {
  test('nothing under the formula language: a sheet’s values are computed on the server only', () => {
    const closure = [...islandClosure()]
    expect(closure.length).toBeGreaterThan(10)
    const formula = closure.filter((file) => file.startsWith(FORMULA))
    expect(formula.map((file) => relative(SOURCE, file))).toEqual([])
  })

  test('nothing of a document’s definitions: named ranges and functions are read on the server only', () => {
    const closure = islandClosure()
    expect(closure.has(join(ADVANCED, 'sheet-batch-service.ts'))).toBe(true)
    expect(closure.has(join(ADVANCED, 'sheet-definitions-service.ts'))).toBe(false)
    expect(closure.has(join(ADVANCED, 'sheet-recalculation-service.ts'))).toBe(false)
  })

  test('nothing of a goal seek’s search: the server computes it, the island sends it', () => {
    expect(islandClosure().has(join(ADVANCED, 'sheet-goal-seek-service.ts'))).toBe(false)
  })

  test('no module the island loads when it mounts holds the clean-up dialogs: they are lazy', () => {
    const closure = mountClosure()
    expect(closure.has(join(ISLAND, 'sheet-data-tools.tsx'))).toBe(true)
    expect(closure.has(join(ISLAND, 'sheet-clean-up-dialog.tsx'))).toBe(false)
    expect(closure.has(join(ISLAND, 'sheet-clean-up-fields.tsx'))).toBe(false)
  })

  test('no module the island loads when it mounts holds the find bar, find and replace, or the merge and resize dialogs', () => {
    const closure = mountClosure()
    expect(closure.has(join(ISLAND, 'sheet-toolbar.tsx'))).toBe(true)
    for (const lazy of [
      'sheet-find-replace.tsx',
      'sheet-replace-dialog.tsx',
      'sheet-format-dialog.tsx',
    ]) {
      expect(closure.has(join(ISLAND, lazy))).toBe(false)
    }
  })

  test('each lazy chunk imports no module the island loads when it mounts, and nothing of the domain', () => {
    const closure = mountClosure()
    for (const lazy of [
      'sheet-find-replace.tsx',
      'sheet-replace-dialog.tsx',
      'sheet-format-dialog.tsx',
    ]) {
      const imported = runtimeImportsOf(join(ISLAND, lazy), true)
      expect(
        imported.filter((file) => closure.has(file)).map((file) => relative(SOURCE, file))
      ).toEqual([])
      // The engine chunk alone brings domain code: the matcher, the find services and the layout engine.
      expect(imported.filter((file) => file.includes('/domain/'))).toEqual([])
    }
  })

  test('no module the island loads when it mounts holds the layout engine, the matcher or the find services', () => {
    const closure = mountClosure()
    const held = [...closure].filter(
      (file) =>
        file.startsWith(join(SOURCE, 'domain/kernel/matching/')) ||
        [
          join(ADVANCED, 'sheet-layout-service.ts'),
          join(ADVANCED, 'sheet-layout-carry-service.ts'),
          join(ADVANCED, 'sheet-layout-span-service.ts'),
          join(ADVANCED, 'sheet-cover-sweep-service.ts'),
          join(ADVANCED, 'sheet-layout-engine-service.ts'),
          join(ADVANCED, 'sheet-find-service.ts'),
          join(ADVANCED, 'sheet-find-pattern-service.ts'),
          join(ISLAND, 'sheet-engine.ts'),
          join(ISLAND, 'sheet-find-replace.tsx'),
          join(ISLAND, 'sheet-replace-dialog.tsx'),
          join(ISLAND, 'use-sheet-find-state.ts'),
          join(ISLAND, 'sheet-format-dialog.tsx'),
          join(ISLAND, 'sheet-clean-up-dialog.tsx'),
        ].includes(file)
    )
    expect(held.map((file) => relative(SOURCE, file))).toEqual([])
  })

  test('of the lazy chunks, the engine chunk alone imports domain code, and only domain code', () => {
    const entries = [...islandClosure()]
      .filter((file) => file.startsWith(ISLAND))
      .flatMap((file) =>
        new Bun.Transpiler({ loader: file.endsWith('.tsx') ? 'tsx' : 'ts' })
          .scanImports(readFileSync(file, 'utf8'))
          .filter(({ kind }) => kind === 'dynamic-import')
          .flatMap(({ path }) => resolveSpecifier(path, file) ?? [])
      )
    // The page's write runtime is every island's, not a chunk of the sheet: a batch
    // is a write of the page (ADR-068), loaded on the first one; its own budget holds it.
    const writeRuntime = join(SOURCE, 'presentation/islands/runtime/apply-write.ts')
    expect(entries).toContain(writeRuntime)
    // Exempt only as a lazy root: the island never loads it, nor its domain words, when it mounts.
    expect(mountClosure().has(writeRuntime)).toBe(false)
    const lazy = [...new Set(entries)].filter((root) => root !== writeRuntime)
    expect(lazy.length).toBeGreaterThan(3)
    const closureOf = (root: string): readonly string[] => {
      const seen = new Set<string>()
      const queue = [root]
      while (queue.length > 0) {
        const file = queue.pop()!
        if (seen.has(file) || !/\.tsx?$/.test(file)) continue
        seen.add(file)
        queue.push(...runtimeImportsOf(file, true))
      }
      return [...seen]
    }
    const withDomain = lazy.filter((root) =>
      closureOf(root).some((file) => file.includes('/domain/'))
    )
    expect(withDomain.map((file) => relative(ISLAND, file))).toEqual(['sheet-engine.ts'])
    // Every other lazy chunk shares nothing with the mount: no shared chunk but the engine's.
    const mount = mountClosure()
    const sharing = lazy
      .filter((root) => !root.endsWith('sheet-engine.ts'))
      .flatMap((root) => closureOf(root).filter((file) => mount.has(file)))
    expect(sharing.map((file) => relative(SOURCE, file))).toEqual([])
    const engineImports = runtimeImportsOf(join(ISLAND, 'sheet-engine.ts'), true)
    expect(engineImports.every((file) => file.startsWith(join(SOURCE, 'domain/')))).toBe(true)
  })

  test('the island applies a batch with keepFormulasAsStored: it computes no formula', () => {
    const edits = readFileSync(join(ISLAND, 'sheet-edits.ts'), 'utf8')
    expect(edits).toMatch(/applySheetBatch\([^)]*keepFormulasAsStored,\s*\{[^}]*\},?\s*\)/)
  })
})
