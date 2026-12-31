/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Reading a directory of built JavaScript chunks, measuring how often a
 * library's body appears across them, and splitting the client runtime into
 * the chunks every page downloads and the ones an `import()` loads on first use.
 *
 * Shared by the two budget gates that read the client build: Performance Budget
 * Drift (`scripts/drift/check-performance-budget.ts`), whose every budget is
 * computed from these functions, and Island Payload Budget
 * (`scripts/drift/check-island-payload-budget.ts`), which reads chunk sources to
 * prove its library markers are live.
 */

import { existsSync, readFileSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'
import { listDirSync } from './walk'

/** A built JavaScript chunk, with its source retained for marker matching. */
export interface Chunk {
  readonly name: string
  readonly size: number
  readonly source: string
}

/**
 * Read every `*.js` file directly inside `dir`. A missing directory yields an
 * empty list rather than throwing, so the sentinels — not a stack trace — report
 * a collapsed walk.
 */
export const readJsChunks = (dir: string): readonly Chunk[] => {
  // The `existsSync` guard replaces a `catch { return [] }`. Same outcome for a
  // directory that was never built — which is the case the sentinels report on —
  // but a directory that EXISTS and cannot be read now throws through
  // `listDirSync` instead of reading as "no chunks", which is the one reading a
  // budget check must never produce silently.
  if (!existsSync(dir)) return []
  return listDirSync({ root: dir })
    .map((absolute) => basename(absolute))
    .filter((name) => name.endsWith('.js'))
    .map((name) => ({
      name,
      size: statSync(join(dir, name)).size,
      source: readFileSync(join(dir, name), 'utf-8'),
    }))
}

/** Total bytes of every `*.js` file directly inside `dir`. */
export const sumJsBytes = (dir: string): number =>
  readJsChunks(dir).reduce((total, chunk) => total + chunk.size, 0)

/** One library's footprint across the chunks that contain it. */
export interface DuplicationMeasure {
  readonly name: string
  readonly chunks: readonly Chunk[]
  readonly totalBytes: number
  readonly largestBytes: number
  readonly ratio: number
}

/**
 * For each library, find every chunk whose source contains any of its markers
 * and compute its duplication ratio: total bytes of the chunks holding it over
 * the largest one (1.0 = one copy, ~2.0 = a genuine second copy). A library
 * present in no chunk yields ratio 0, so a caller's liveness assertion can see
 * it rather than skip it silently.
 */
export const measureDuplication = (
  chunks: readonly Chunk[],
  libraries: readonly { readonly name: string; readonly markers: readonly string[] }[]
): readonly DuplicationMeasure[] =>
  libraries.map((library) => {
    const hits = chunks
      .filter((chunk) => library.markers.some((marker) => chunk.source.includes(marker)))
      .toSorted((a, b) => b.size - a.size)
    const totalBytes = hits.reduce((total, chunk) => total + chunk.size, 0)
    const largestBytes = hits[0]?.size ?? 0
    return {
      name: library.name,
      chunks: hits,
      totalBytes,
      largestBytes,
      ratio: largestBytes === 0 ? 0 : totalBytes / largestBytes,
    }
  })

// =============================================================================
// The client runtime's import graph: which chunks EVERY page loads
// =============================================================================

/** The relative module specifiers one built ES module imports, split by kind. */
export interface ChunkImports {
  /** `import … from "x"`, `import "x"`, `export … from "x"`: fetched before the module runs. */
  readonly static: readonly string[]
  /** `import("x")` with a literal specifier: fetched only when that code path runs. */
  readonly dynamic: readonly string[]
}

// `import{a}from"x"`, `import a from "x"`, `import"x"`, `export*from"x"`, `export{a}from"x"`.
// The binding list may hold identifiers, `*`, braces, commas, `as` and whitespace and nothing else,
// so a quoted string elsewhere in the source (the loader's preload map is full of chunk paths)
// cannot read as an import. `import(` and `import.meta` never match: `(` and `.` are outside it.
const STATIC_IMPORT = /\b(?:import|export)\s*(?:[\w$*{},\s]*?\bfrom\s*)?["']([^"']+)["']/g
const DYNAMIC_IMPORT = /\bimport\(\s*["']([^"']+)["']\s*\)/g

/** Every literal import specifier in a minified ES module, static and dynamic apart. */
export const parseChunkImports = (source: string): ChunkImports => ({
  static: [...source.matchAll(STATIC_IMPORT)].map((match) => match[1] ?? ''),
  dynamic: [...source.matchAll(DYNAMIC_IMPORT)].map((match) => match[1] ?? ''),
})

/** A module of the client runtime build, keyed by its path relative to the build root. */
export interface RuntimeModule extends Chunk {
  /** POSIX path relative to the build root, e.g. `client-bundle.js`, `client-chunks/x-1.js`. */
  readonly path: string
}

/** The client runtime split into what every page downloads and what loads on first use. */
export interface RuntimePartition {
  /** The loader, the core chunk, and everything either reaches by STATIC import. */
  readonly eager: readonly RuntimeModule[]
  /** Every other chunk: reachable only through at least one `import()`. */
  readonly lazy: readonly RuntimeModule[]
}

/** Resolve a relative specifier against the build-root-relative path of the module importing it. */
export const resolveSpecifier = (from: string, specifier: string): string => {
  const parts = [...from.split('/').slice(0, -1), ...specifier.split('/')]
  return parts
    .reduce<readonly string[]>(
      (out, part) =>
        part === '.' || part === '' ? out : part === '..' ? out.slice(0, -1) : [...out, part],
      []
    )
    .join('/')
}

/**
 * Partition the client runtime into its EAGER and LAZY chunks by walking the real import graph.
 *
 * The roots are the loader and the one core chunk: the loader reaches core through an `import()`,
 * but every page runs `core`, so core is universal by definition rather than by edge kind. Eager is
 * the closure of those two over STATIC edges, since a static import is fetched before its importer
 * runs. Everything else is lazy, and must be REACHED — through at least one `import()` — from the
 * roots.
 *
 * Fails closed, by throwing rather than classifying, on every reading it cannot vouch for: no core
 * chunk or more than one, a loader that never names core, a relative specifier that resolves to no
 * module of the build (the graph points at bytes nobody weighed), a bare or absolute specifier (the
 * browser build has none), and a chunk reachable from nothing. That last one is the escape a
 * byte budget most needs closing: a chunk loaded by a mechanism this walk cannot see would
 * otherwise drop out of the universal payload and read as lazy, so it is refused instead.
 */
export const partitionClientRuntime = (
  loader: RuntimeModule,
  chunks: readonly RuntimeModule[],
  corePrefix: string
): RuntimePartition => {
  const byPath = new Map([loader, ...chunks].map((module) => [module.path, module] as const))
  const core = chunks.filter((chunk) => chunk.name.startsWith(corePrefix))
  if (core.length !== 1 || core[0] === undefined) {
    throw new Error(
      `client runtime partition: expected exactly one \`${corePrefix}*.js\` chunk, found ` +
        `${core.length}. The universal payload is defined from it, so nothing can be classified.`
    )
  }
  const edges = (module: RuntimeModule): { readonly to: string; readonly eager: boolean }[] => {
    const imports = parseChunkImports(module.source)
    return [
      ...imports.static.map((spec) => ({ spec, eager: true })),
      ...imports.dynamic.map((spec) => ({ spec, eager: false })),
    ].map(({ spec, eager }) => {
      if (!spec.startsWith('./') && !spec.startsWith('../')) {
        throw new Error(
          `client runtime partition: ${module.path} imports "${spec}", which is not relative. ` +
            `The browser build bundles everything, so this walk cannot weigh where it points.`
        )
      }
      const to = resolveSpecifier(module.path, spec)
      if (!byPath.has(to)) {
        throw new Error(
          `client runtime partition: ${module.path} imports "${spec}" (${to}), which is not a ` +
            `module of the build. Bytes the page fetches would go unweighed.`
        )
      }
      return { to, eager }
    })
  }
  const graph = new Map([...byPath.values()].map((module) => [module.path, edges(module)]))
  if (!(graph.get(loader.path) ?? []).some((edge) => edge.to === core[0]?.path)) {
    throw new Error(
      `client runtime partition: the loader ${loader.path} never imports ${core[0].path}, so the ` +
        `core feature is not reached the way this walk assumes every page reaches it.`
    )
  }
  const closure = (roots: readonly string[], eagerOnly: boolean): ReadonlySet<string> => {
    const seen = new Set<string>()
    const stack = [...roots]
    while (stack.length > 0) {
      const path = stack.pop() ?? ''
      if (seen.has(path)) continue
      seen.add(path)
      for (const edge of graph.get(path) ?? []) if (edge.eager || !eagerOnly) stack.push(edge.to)
    }
    return seen
  }
  const roots = [loader.path, core[0].path]
  const eagerPaths = closure(roots, true)
  const reachable = closure(roots, false)
  const orphans = chunks.filter((chunk) => !reachable.has(chunk.path))
  if (orphans.length > 0) {
    throw new Error(
      `client runtime partition: ${orphans.map((o) => o.path).join(', ')} is imported by no ` +
        `module reachable from the loader. Whether a page loads it cannot be told, so it is ` +
        `neither counted as lazy nor dropped from the universal payload: find what loads it.`
    )
  }
  return {
    eager: [loader, ...chunks.filter((chunk) => eagerPaths.has(chunk.path))],
    lazy: chunks.filter((chunk) => !eagerPaths.has(chunk.path)),
  }
}

/**
 * Read the client runtime from a build root (`<root>/client-bundle.js` plus `<root>/<chunksDir>/`)
 * and partition it with {@link partitionClientRuntime}.
 */
export const readClientRuntime = (
  root: string,
  chunksDir: string,
  corePrefix: string
): RuntimePartition =>
  partitionClientRuntime(
    {
      path: 'client-bundle.js',
      name: 'client-bundle.js',
      size: statSync(join(root, 'client-bundle.js')).size,
      source: readFileSync(join(root, 'client-bundle.js'), 'utf-8'),
    },
    readJsChunks(join(root, chunksDir)).map((chunk) => ({
      ...chunk,
      path: `${chunksDir}/${chunk.name}`,
    })),
    corePrefix
  )

const runtimeModule = (path: string, source: string): RuntimeModule => ({
  path,
  name: basename(path),
  size: Buffer.byteLength(source),
  source,
})

const joinedPaths = (set: readonly RuntimeModule[]): string =>
  set
    .map((entry) => entry.path)
    .toSorted()
    .join(', ')

/**
 * Prove the eager/lazy split on a graph shaped like the real one, before a real reading is trusted:
 * the loader statically imports a helper, `import()`s core and carries the chunk paths in a string
 * array (Bun's preload map); core statically imports the helper and `import()`s a menu. Universal
 * must be loader + helper + core and never the menu. If the walk stops following static edges, or
 * starts following dynamic ones or quoted strings, the universal budget weighs the wrong set — so
 * this throws rather than reporting a finding.
 */
export const runPartitionCanary = (corePrefix: string): void => {
  const helper = runtimeModule('client-chunks/helper-1.js', 'export const t=1')
  const menu = runtimeModule('client-chunks/menu-2.js', 'export const f=1')
  const core = runtimeModule(
    `client-chunks/${corePrefix}3.js`,
    'import{t}from"./helper-1.js";const o=()=>import("./menu-2.js")'
  )
  const loader = runtimeModule(
    'client-bundle.js',
    'import{t}from"./client-chunks/helper-1.js";var c=[["./client-chunks/menu-2.js"]];' +
      `import("./client-chunks/${corePrefix}3.js")`
  )
  const { eager, lazy } = partitionClientRuntime(loader, [helper, menu, core], corePrefix)
  if (
    joinedPaths(eager) !== joinedPaths([loader, helper, core]) ||
    joinedPaths(lazy) !== menu.path
  ) {
    throw new Error(
      `aggregation canary: the client runtime partition put [${joinedPaths(eager)}] in the universal ` +
        `payload and [${joinedPaths(lazy)}] in the lazy one; expected the loader, helper and core ` +
        `universal and only the menu lazy. The universal budget is weighing the wrong chunks.`
    )
  }
}
