/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import { parser } from 'typescript-eslint'
import rule, { reachesVendorTree } from './no-vendor-import'

/**
 * Behavioural contract for `sovrium/no-vendor-import`.
 *
 * The NEGATIVE half is load-bearing. `vendor` appears as a substring in real
 * identifiers in this repo (the AI docs discuss "vendor SDKs"), and a substring match
 * would report a file whose only sin is a similar word.
 *
 * The config carries an explicit `files` glob because flat config matches only
 * JavaScript extensions by default — a `.ts` filename otherwise yields "No
 * matching configuration found" and lints NOTHING, which reads as "the rule
 * stayed silent". Every silence assertion below would then pass vacuously.
 *
 * It also carries the TypeScript parser, for the same reason at the syntax
 * level: espree rejects `import type … from …` outright, so under the default
 * parser the type-only fixture would throw rather than assert, and any future
 * TS-only fixture would silently become a parse error dressed as a failure.
 */
const linter = new Linter({ configType: 'flat' })

const config = [
  {
    files: ['**/*.{js,ts,tsx}'],
    plugins: { sovrium: { rules: { 'no-vendor-import': rule } } },
    rules: { 'sovrium/no-vendor-import': 'error' },
    languageOptions: { parser, ecmaVersion: 2022 as const, sourceType: 'module' as const },
  },
] as unknown as Linter.Config[]

const lint = (source: string): readonly Linter.LintMessage[] => {
  const messages = linter.verify(source, config, 'src/infrastructure/probe.ts')
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) {
    throw new Error(`Fixture failed to parse: ${fatal.map((m) => m.message).join('; ')}`)
  }
  return messages
}

const idsOf = (source: string): readonly string[] => lint(source).map((m) => m.messageId ?? '?')

describe('imports that reach into vendor/', () => {
  test('flags a relative static import', () => {
    expect(idsOf(`import { Hono } from '../../vendor/hono/src/hono'`)).toEqual(['vendorImport'])
  })

  test('flags a deep relative climb', () => {
    expect(idsOf(`import x from '../../../../vendor/effect/packages/effect/src/Schema'`)).toEqual([
      'vendorImport',
    ])
  })

  test('flags a root-relative specifier', () => {
    expect(idsOf(`import x from 'vendor/drizzle-orm/drizzle-orm/src/index'`)).toEqual([
      'vendorImport',
    ])
  })

  test('flags a type-only import — a fork is a fork at the type level too', () => {
    expect(idsOf(`import type { Env } from '../vendor/hono/src/types'`)).toEqual(['vendorImport'])
  })

  test('flags a re-export', () => {
    expect(idsOf(`export { Hono } from '../vendor/hono/src/hono'`)).toEqual(['vendorImport'])
  })

  test('flags an export-all', () => {
    expect(idsOf(`export * from '../vendor/hono/src/hono'`)).toEqual(['vendorImport'])
  })

  test('flags a dynamic import', () => {
    expect(idsOf(`const m = () => import('../vendor/hono/src/hono')`)).toEqual(['vendorImport'])
  })

  test('flags a require', () => {
    expect(idsOf(`const m = require('../vendor/better-auth/packages/better-auth/src')`)).toEqual([
      'vendorImport',
    ])
  })

  test('names the offending specifier so the message is actionable', () => {
    const [message] = lint(`import { Hono } from '../../vendor/hono/src/hono'`)
    expect(message?.message).toContain('../../vendor/hono/src/hono')
  })
})

describe('negative controls — the npm package is the supported route', () => {
  test.each(['hono', 'drizzle-orm', 'effect', 'better-auth/adapters/drizzle'])(
    'a bare specifier (%s) is silent',
    (specifier) => {
      expect(idsOf(`import x from '${specifier}'`)).toEqual([])
    }
  )

  test('a bare specifier with a vendor SUBPATH is silent — it resolves via node_modules', () => {
    // An npm package may legitimately expose `vendor/` as a subpath export.
    expect(idsOf(`import x from 'some-pkg/vendor/thing'`)).toEqual([])
  })

  test('a path alias is silent', () => {
    expect(idsOf(`import x from '@/domain/models/app'`)).toEqual([])
  })

  test('a sibling whose name merely STARTS with vendor is silent', () => {
    expect(idsOf(`import x from './vendor-utils'`)).toEqual([])
  })

  test('a sibling whose name merely CONTAINS vendor is silent', () => {
    expect(idsOf(`import x from '../ai/vendored-copy'`)).toEqual([])
  })

  test('a directory named vendors (plural) is a different segment', () => {
    expect(idsOf(`import x from '../vendors/index'`)).toEqual([])
  })

  test('a non-require call with a vendor path argument is ignored', () => {
    // A tooling script legitimately READS the fetched source by
    // path — that is the whole point of fetching it — and must never be flagged.
    expect(idsOf(`const t = Bun.file('vendor/effect/migration/v3-to-v4.md')`)).toEqual([])
  })

  test('a plain string mentioning vendor is ignored', () => {
    expect(idsOf(`const note = 'see vendor/hono for the real implementation'`)).toEqual([])
  })
})

describe('reachesVendorTree — the segment-vs-substring distinction', () => {
  test.each([
    '../vendor/hono/src',
    './vendor/x',
    'vendor/effect/packages',
    '/abs/path/vendor/hono/src',
    '..\\..\\vendor\\hono\\src',
  ])('%s reaches the vendored tree', (specifier) => {
    expect(reachesVendorTree(specifier)).toBe(true)
  })

  test.each([
    'hono',
    'some-pkg/vendor/thing',
    './vendor-utils',
    '../vendored-copy',
    '../vendors/index',
    '@/domain/vendor-notes',
    './my-vendor',
  ])('%s does not', (specifier) => {
    expect(reachesVendorTree(specifier)).toBe(false)
  })
})
