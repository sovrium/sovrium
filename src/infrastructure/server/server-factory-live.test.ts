/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { describe, expect, test } from 'bun:test'

/**
 * Import-order independence of the server composition.
 *
 * `ServerFactoryLive` builds render apps and listeners, which own a domain
 * runtime composed from the app's services. A services layer that also named
 * the factory would make the modules a loop, and importing this file FIRST
 * would throw `Cannot access 'ServerFactoryLive' before initialization`: a boot
 * that works only because something else happens to load the layer module
 * first.
 *
 * Two checks. The structural one walks the static imports out of this module
 * and asserts none leads back to it — the loop itself, wherever an edit
 * introduces it, eager or not. The behavioural one imports each module of that
 * path first, alone, and asserts its binding is initialised.
 *
 * Each behavioural case runs in a fresh process, because the parent `bun test`
 * process has already evaluated half the codebase and its module registry would
 * hide the loop.
 */
const ROOT = resolve(import.meta.dir, '../../..')

const importFirst = (modulePath: string, binding: string): string => {
  const source = `
const mod = await import(${JSON.stringify(`${ROOT}/${modulePath}`)})
console.log(JSON.stringify({ kind: typeof mod[${JSON.stringify(binding)}] }))
process.exit(0)
`
  const child = spawnSync(process.execPath, ['--eval', source], {
    encoding: 'utf8',
    timeout: 60_000,
    cwd: ROOT,
  })
  const line = (child.stdout ?? '')
    .split('\n')
    .reverse()
    .find((l) => l.trim().startsWith('{'))
  if (line === undefined) return `no output; stderr:\n${child.stderr}`
  return (JSON.parse(line) as { readonly kind: string }).kind
}

const SRC = resolve(ROOT, 'src')
const SELF = resolve(import.meta.dir, 'server-factory-live.ts')
const transpilers = {
  ts: new Bun.Transpiler({ loader: 'ts' }),
  tsx: new Bun.Transpiler({ loader: 'tsx' }),
}

const resolveLocal = (specifier: string, from: string): string | undefined => {
  const base = specifier.startsWith('@/')
    ? resolve(SRC, specifier.slice(2))
    : specifier.startsWith('.')
      ? resolve(dirname(from), specifier)
      : undefined
  if (base === undefined) return undefined
  return [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`, base].find(
    (candidate) => /\.tsx?$/.test(candidate) && existsSync(candidate)
  )
}

// Static VALUE imports only: `scanImports` drops type-only imports, and a
// dynamic `import()` is evaluated after its importer, so it cannot cause the
// before-initialisation failure this guards against.
const staticImports = (file: string): readonly string[] =>
  (file.endsWith('.tsx') ? transpilers.tsx : transpilers.ts)
    .scanImports(readFileSync(file, 'utf8'))
    .filter((entry) => entry.kind === 'import-statement')
    .map((entry) => resolveLocal(entry.path, file))
    .filter((target): target is string => target !== undefined)

const pathBackTo = (start: string): readonly string[] | undefined => {
  const walk = (
    frontier: readonly (readonly string[])[],
    seen: ReadonlySet<string>
  ): readonly string[] | undefined => {
    if (frontier.length === 0) return undefined
    const next = frontier.flatMap((path) =>
      staticImports(path[path.length - 1] as string).map((target) => [...path, target])
    )
    const hit = next.find((path) => path[path.length - 1] === start)
    if (hit !== undefined) return hit
    const fresh = next.filter((path) => !seen.has(path[path.length - 1] as string))
    const unique = [...new Map(fresh.map((path) => [path[path.length - 1], path])).values()]
    return walk(
      unique,
      new Set([...seen, ...unique.map((path) => path[path.length - 1] as string)])
    )
  }
  return walk([[start]], new Set([start]))
}

describe('server composition import graph', () => {
  test('Given the static imports of server-factory-live When walked Then none leads back to it', () => {
    const loop = pathBackTo(SELF)?.map((file) => file.slice(ROOT.length + 1))
    expect(loop, `import loop: ${loop?.join(' -> ')}`).toBeUndefined()
  }, 30_000)
})

describe('server composition import order', () => {
  test.each([
    ['src/infrastructure/server/server-factory-live.ts', 'ServerFactoryLive', 'object'],
    ['src/infrastructure/server/domain-runtime.ts', 'createDomainRuntime', 'function'],
    ['src/infrastructure/layers/app-services-layer.ts', 'createAppServicesLayer', 'function'],
    ['src/infrastructure/layers/app-layer.ts', 'createStaticBuildLayer', 'object'],
  ])(
    'Given a cold process When %s is imported first Then %s is initialised',
    (modulePath, binding, kind) => {
      expect(importFirst(modulePath, binding)).toBe(kind)
    },
    70_000
  )
})
