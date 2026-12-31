/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import {
  ALWAYS,
  carvedName,
  dependenciesOf,
  indexUnits,
  moduleSymbols,
  RESIDUAL,
  resolveExport,
  unitCandidates,
  unitKey,
  walkSymbols,
  WHOLE,
  type CarvedEntry,
  type SymbolRef,
} from './css-attribution-symbols'
import { toPosixPath } from './posix-path'
import type ts from 'typescript'

const dir = toPosixPath(mkdtempSync(join(tmpdir(), 'sovrium-css-symbols-')))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const file = (name: string, text: string): string => {
  const path = `${dir}/${name}`
  writeFileSync(path, text)
  return path
}

const recipeX = file(
  'recipe-x.ts',
  `export const X_CLASSES = 'flex gap-x'\nexport const UNUSED = 'grid gap-unused'\n`
)
const recipeY = file(
  'recipe-y.ts',
  `export function y1() { return 'p-y1' }\nexport const y2 = 'p-y2'\n`
)
file(
  'barrel.ts',
  `export { X_CLASSES as BARREL_X } from './recipe-x'\nexport * from './recipe-y'\n`
)
const lazyTarget = file('lazy-target.ts', `export default 'm-lazy'\n`)
const effect = file('effect.ts', `globalThis.__ran = 'm-effect'\n`)
const consumer = file(
  'consumer.ts',
  [
    `import './effect'`,
    `import { BARREL_X } from './barrel'`,
    `import * as Y from './barrel'`,
    `register('m-always')`,
    `// a comment holding text-comment-only`,
    `const local = () => BARREL_X`,
    `const label = { y2: 'not-a-reference' }`,
    `export const view = () => [local(), Y.y1(), label.y2]`,
    `export const loader = () => import('./lazy-target')`,
    `export const registry = { alpha: () => Y.y2, beta: local }`,
  ].join('\n')
)

const presentation = (path: string): boolean => path.startsWith(dir)
const symbols = moduleSymbols(consumer)

describe('moduleSymbols and resolveExport', () => {
  test('reads declarations, imports, the always statements and side-effect imports', () => {
    expect([...symbols.decls.keys()].toSorted()).toEqual([
      'label',
      'loader',
      'local',
      'registry',
      'view',
    ])
    expect(symbols.always).toHaveLength(1)
    expect(symbols.sideEffects).toEqual([effect])
    expect(symbols.imports.get('Y')?.name).toBe(WHOLE)
  })

  test('follows a renaming re-export and an `export *` to the declaring module', () => {
    expect(resolveExport(`${dir}/barrel.ts`, 'BARREL_X', presentation)).toEqual({
      module: recipeX,
      name: 'X_CLASSES',
    })
    expect(resolveExport(`${dir}/barrel.ts`, 'y1', presentation)).toEqual({
      module: recipeY,
      name: 'y1',
    })
  })

  test('an export it cannot find, or a module it may not parse, is the whole module', () => {
    expect(resolveExport(`${dir}/barrel.ts`, 'nope', presentation).name).toBe(WHOLE)
    expect(resolveExport(recipeX, 'X_CLASSES', () => false).name).toBe(WHOLE)
  })
})

describe('dependenciesOf', () => {
  const index = indexUnits([])
  const depsOf = (name: string): readonly string[] =>
    dependenciesOf(symbols, index.nodesOf({ module: consumer, name }), index.carved, presentation)
      .map(unitKey)
      // A declaration names itself; that self-reference is harmless.
      .filter((key) => key !== unitKey({ module: consumer, name }))
      .toSorted()

  test('names the declarations a unit reads, through barrels and namespace members', () => {
    expect(depsOf('view')).toEqual(
      [
        unitKey({ module: consumer, name: 'label' }),
        unitKey({ module: consumer, name: 'local' }),
        unitKey({ module: consumer, name: ALWAYS }),
        unitKey({ module: effect, name: WHOLE }),
        unitKey({ module: recipeY, name: 'y1' }),
      ].toSorted()
    )
    expect(depsOf('local')).toContain(unitKey({ module: recipeX, name: 'X_CLASSES' }))
  })

  test('a property NAME is not a reference to the declaration it shares a name with', () => {
    expect(depsOf('label')).not.toContain(unitKey({ module: recipeY, name: 'y2' }))
  })

  test('a dynamic import is its whole target module', () => {
    expect(depsOf('loader')).toContain(unitKey({ module: lazyTarget, name: WHOLE }))
  })
})

describe('carving a registry entry out of the literal declaring it', () => {
  const literal = (symbols.decls.get('registry')?.[0] as ts.VariableDeclaration)
    .initializer as ts.ObjectLiteralExpression
  const entries: CarvedEntry[] = literal.properties.map((property) => ({
    key: (property.name as ts.Identifier).text,
    module: consumer,
    node: (property as ts.PropertyAssignment).initializer,
  }))
  const index = indexUnits(entries)
  const [alpha] = entries as [CarvedEntry]
  const alphaRef = { module: consumer, name: carvedName(alpha) }

  test('the declaration no longer reaches what its entries read', () => {
    const deps = dependenciesOf(
      symbols,
      index.nodesOf({ module: consumer, name: 'registry' }),
      index.carved,
      presentation
    ).map(unitKey)
    expect(deps).not.toContain(unitKey({ module: recipeY, name: 'y2' }))
    expect(deps).not.toContain(unitKey({ module: consumer, name: 'local' }))
  })

  test('the carved entry is its own unit and reaches what it reads', () => {
    expect(index.unitsOf(consumer).map(unitKey)).toContain(unitKey(alphaRef))
    const reached = walkSymbols([alphaRef], {
      index,
      walkable: presentation,
      resolvable: presentation,
    })
    expect(reached.has(unitKey({ module: recipeY, name: 'y2' }))).toBe(true)
    expect(reached.has(unitKey({ module: recipeY, name: 'y1' }))).toBe(false)
    expect(reached.has(unitKey({ module: recipeX, name: 'UNUSED' }))).toBe(false)
  })
})

describe('unitCandidates', () => {
  const index = indexUnits([])
  const fileScan = ['flex', 'text-comment-only', 'not-a-reference', 'm-always']
  const units = unitCandidates(consumer, fileScan, index)
  const of = (ref: SymbolRef): readonly string[] =>
    units.find((unit) => unitKey(unit.ref) === unitKey(ref))?.candidates ?? []

  test('a token found only in a comment lands in the residual, a literal in its declaration', () => {
    expect(of({ module: consumer, name: RESIDUAL })).toContain('text-comment-only')
    expect(of({ module: consumer, name: 'label' })).toContain('not-a-reference')
    expect(of({ module: consumer, name: ALWAYS })).toContain('m-always')
  })

  test('the units and the residual together hold every token of the file scan', () => {
    const union = new Set(units.flatMap((unit) => unit.candidates))
    for (const token of fileScan) expect(union.has(token), token).toBe(true)
  })
})

describe('walkSymbols', () => {
  const index = indexUnits([])

  test('a WHOLE reference reaches every unit of its module, and nothing past a non-walkable one', () => {
    const reached = walkSymbols([{ module: recipeX, name: WHOLE }], {
      index,
      walkable: presentation,
      resolvable: presentation,
    })
    expect([...reached].toSorted()).toEqual(
      [
        unitKey({ module: recipeX, name: 'UNUSED' }),
        unitKey({ module: recipeX, name: 'X_CLASSES' }),
      ].toSorted()
    )
    const blocked = walkSymbols([{ module: consumer, name: 'local' }], {
      index,
      walkable: (path) => path === consumer,
      resolvable: presentation,
    })
    expect(blocked.has(unitKey({ module: recipeX, name: 'X_CLASSES' }))).toBe(false)
  })

  test('expand adds the units a reference into a loader hub stands for', () => {
    const reached = walkSymbols([{ module: recipeX, name: 'X_CLASSES' }], {
      index,
      walkable: presentation,
      resolvable: presentation,
      expand: (ref) => (ref.name === 'X_CLASSES' ? [{ module: lazyTarget, name: WHOLE }] : []),
    })
    expect(reached.has(unitKey({ module: lazyTarget, name: 'default' }))).toBe(true)
  })

  test('a stop unit is never entered, even from a WHOLE root, and its own deps stay unreached', () => {
    const stopUnits = new Set([unitKey({ module: recipeX, name: 'UNUSED' })])
    const reached = walkSymbols([{ module: recipeX, name: WHOLE }], {
      index,
      walkable: presentation,
      resolvable: presentation,
      stopUnits,
    })
    expect([...reached]).toEqual([unitKey({ module: recipeX, name: 'X_CLASSES' })])
  })
})
