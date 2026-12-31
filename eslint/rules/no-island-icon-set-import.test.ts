/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import { parser } from 'typescript-eslint'
import rule, { isIconPackage, reachesLucideResolver } from './no-island-icon-set-import'

/**
 * Behavioural contract for `sovrium/no-island-icon-set-import`.
 *
 * The NEGATIVE half is the load-bearing one, twice over:
 *
 *   - `import { Icon } from 'lucide-react'` is the shape `lucide-glyph.tsx`
 *     ships and MUST stay silent. If it ever reported, the only fix available at
 *     the call site would be a disable comment, and the rule would be deleted.
 *   - `lucide-resolver` is matched on the last PATH SEGMENT, not as a substring,
 *     so a hypothetical `lucide-resolver-cache` or `./my-lucide-resolvers` is
 *     silent.
 *
 * Two harness details, both learned expensively elsewhere in this directory:
 * the config carries an explicit `files` glob because flat config matches only
 * JavaScript extensions by default — a `.ts` filename otherwise lints NOTHING,
 * which reads exactly like "the rule stayed silent" and makes every silence
 * assertion below pass vacuously. And it carries the TypeScript parser, so a
 * `import type …` fixture asserts rather than throwing.
 */
const linter = new Linter({ configType: 'flat' })

const config = [
  {
    files: ['**/*.{js,ts,tsx}'],
    plugins: { sovrium: { rules: { 'no-island-icon-set-import': rule } } },
    rules: { 'sovrium/no-island-icon-set-import': 'error' },
    languageOptions: { parser, ecmaVersion: 2022 as const, sourceType: 'module' as const },
  },
] as unknown as Linter.Config[]

const lint = (source: string): readonly Linter.LintMessage[] => {
  const messages = linter.verify(source, config, 'src/presentation/islands/probe.tsx')
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) {
    throw new Error(`Fixture failed to parse: ${fatal.map((m) => m.message).join('; ')}`)
  }
  return messages
}

const idsOf = (source: string): readonly string[] => lint(source).map((m) => m.messageId ?? '?')

/**
 * The harness is only meaningful if it lints at all. A `files` glob that stops
 * matching turns every `toEqual([])` below green while checking nothing, so one
 * known-bad fixture proves the pipeline before any silence is trusted.
 */
describe('harness', () => {
  test('the fixture path is actually linted', () => {
    expect(idsOf(`import * as L from 'lucide-react'`)).not.toEqual([])
  })
})

describe('the server-side resolver is banned from island code', () => {
  test('flags the aliased specifier', () => {
    expect(
      idsOf(`import { resolveLucideIcon } from '@/presentation/render/elements/lucide-resolver'`)
    ).toEqual(['resolverImport'])
  })

  test('flags a relative specifier', () => {
    expect(idsOf(`import { resolveLucideIcon } from '../../utils/lucide-resolver'`)).toEqual([
      'resolverImport',
    ])
  })

  test('flags an explicit extension', () => {
    expect(idsOf(`import x from './lucide-resolver.ts'`)).toEqual(['resolverImport'])
  })

  test('flags a type-only import — the value import is one edit away', () => {
    expect(
      idsOf(`import type { X } from '@/presentation/render/elements/lucide-resolver'`)
    ).toEqual(['resolverImport'])
  })

  test('flags a dynamic import', () => {
    expect(
      idsOf(`const f = () => import('@/presentation/render/elements/lucide-resolver')`)
    ).toEqual(['resolverImport'])
  })

  test('flags a re-export', () => {
    expect(idsOf(`export { resolveLucideIcon } from '../../utils/lucide-resolver'`)).toEqual([
      'resolverImport',
    ])
  })

  test('flags require()', () => {
    expect(idsOf(`const r = require('../../utils/lucide-resolver')`)).toEqual(['resolverImport'])
  })

  test('SILENT on the client-safe glyph module', () => {
    expect(idsOf(`import { LucideGlyph } from '@/presentation/design/lucide-glyph'`)).toEqual([])
  })

  test('SILENT on a module whose name merely CONTAINS the resolver name', () => {
    expect(idsOf(`import x from './lucide-resolver-cache'`)).toEqual([])
  })
})

describe('lucide-react import shapes', () => {
  test('SILENT on the one sanctioned shape — this is what lucide-glyph.tsx ships', () => {
    expect(idsOf(`import { Icon } from 'lucide-react'`)).toEqual([])
  })

  test('flags a namespace import — unshakeable by construction', () => {
    expect(idsOf(`import * as LucideIcons from 'lucide-react'`)).toEqual(['iconSetImport'])
  })

  test('flags a default import', () => {
    expect(idsOf(`import Lucide from 'lucide-react'`)).toEqual(['iconSetImport'])
  })

  test('flags a side-effect import', () => {
    expect(idsOf(`import 'lucide-react'`)).toEqual(['iconSetImport'])
  })

  test('flags a named icon import — one icon path in islands, not two', () => {
    expect(idsOf(`import { Moon } from 'lucide-react'`)).toEqual(['iconSetImport'])
  })

  test('reports each disallowed name, and lets Icon through beside them', () => {
    expect(idsOf(`import { Icon, Moon, Sun } from 'lucide-react'`)).toEqual([
      'iconSetImport',
      'iconSetImport',
    ])
  })

  test('flags a renamed icon import — the alias does not change what is retained', () => {
    expect(idsOf(`import { Moon as M } from 'lucide-react'`)).toEqual(['iconSetImport'])
  })

  test('flags a subpath — dynamicIconImports measured WORSE than the namespace', () => {
    expect(idsOf(`import icons from 'lucide-react/dynamicIconImports'`)).toEqual(['iconSetImport'])
  })

  test('flags a dynamic import of the package', () => {
    expect(idsOf(`const f = () => import('lucide-react')`)).toEqual(['iconSetImport'])
  })

  test('flags an export-all', () => {
    expect(idsOf(`export * from 'lucide-react'`)).toEqual(['iconSetImport'])
  })

  test('SILENT on an unrelated package', () => {
    expect(idsOf(`import { useState } from 'react'`)).toEqual([])
  })

  test('SILENT on a local module whose path merely ends in the package name', () => {
    expect(idsOf(`import x from './vendor/lucide-react'`)).toEqual([])
  })
})

describe('reachesLucideResolver — segment equality, not substring', () => {
  test.each([
    ['@/presentation/render/elements/lucide-resolver', true],
    ['../../utils/lucide-resolver', true],
    ['./lucide-resolver', true],
    ['./lucide-resolver.tsx', true],
    ['lucide-resolver', true],
    ['./lucide-resolver-cache', false],
    ['@/presentation/design/lucide-glyph', false],
    ['@/presentation/design/lucide-icon-node', false],
    ['./resolver', false],
  ] as const)('%s -> %s', (specifier, expected) => {
    expect(reachesLucideResolver(specifier)).toBe(expected)
  })
})

describe('isIconPackage — the npm package, not a lookalike path', () => {
  test.each([
    ['lucide-react', true],
    ['lucide-react/dynamicIconImports', true],
    ['./lucide-react', false],
    ['../vendor/lucide-react', false],
    ['lucide-react-native', false],
    ['react', false],
  ] as const)('%s -> %s', (specifier, expected) => {
    expect(isIconPackage(specifier)).toBe(expected)
  })
})
