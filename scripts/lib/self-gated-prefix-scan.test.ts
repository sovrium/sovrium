/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { FloorViolation } from './drift/floors'
import { findSessionWrites, scanSessionReaders } from './self-gated-prefix-scan'
import { comparePrefixes, reviewSelfGatedPrefixes } from './self-gated-prefixes'
import { parseModule } from './ts-ast-reader'

const scan = (source: string) =>
  scanSessionReaders(parseModule('/x/routes.ts', source), 'routes.ts')
const pathsOf = (source: string): readonly string[] =>
  scan(source).selfGated.map(({ path }) => path)

describe('scanSessionReaders: which prefixes have no gate', () => {
  test('reports a reader alone and not a reader beside its gate', () => {
    const source = `const chain = () => hono
      .use('/api/gated', authMiddleware(auth))
      .use('/api/gated', requireAuth())
      .use('/api/open/*', authMiddleware(auth))`
    expect(pathsOf(source)).toEqual(['/api/open/*'])
    expect(scan(source).registrations).toBe(2)
  })

  test.each([
    'requireAuthOrGuestComment(app)',
    'requireAdmin(app)',
    'requireAdminTier(app)',
    'requireAdminEditor(app)',
    'requireAdminAsUnknownRoute(app)',
  ])('counts %s as a gate', (gate) => {
    expect(
      pathsOf(`const chain = () => hono.use('/a', authMiddleware(auth)).use('/a', ${gate})`)
    ).toEqual([])
  })

  test('reads a gate passed in the same registration, after the reader', () => {
    expect(pathsOf("hono.use('/a', authMiddleware(auth), requireAdminTier(app))")).toEqual([])
  })

  test('does not count a gate wrapped in another function, which may skip it', () => {
    expect(
      pathsOf("hono.use('/a', authMiddleware(auth)).use('/a', unless(requireAuth()))")
    ).toEqual(['/a'])
  })

  test('does not count a gate standing only in the chain with no sign-in', () => {
    const twoArms = `const chain = () => {
      const read = auth ? hono.use('/a', authMiddleware(auth)) : hono
      return auth ? read : read.use('/a', requireAuth())
    }`
    expect(pathsOf(twoArms)).toEqual(['/a'])
    expect(pathsOf(twoArms.replace('auth ? read :', '!auth ? read :'))).toEqual(['/a'])
  })

  test('counts a gate standing in the same arm, or under no condition', () => {
    const sameArm = `const chain = () => {
      const read = auth ? hono.use('/a', authMiddleware(auth)) : hono
      return auth ? read.use('/a', requireAuth()) : read
    }`
    const always = `const chain = () =>
      (auth ? hono.use('/a', authMiddleware(auth)) : hono).use('/a', requireAuth())`
    expect(pathsOf(sameArm)).toEqual([])
    expect(pathsOf(always)).toEqual([])
  })

  test('does not count a gate another function registers on the same path', () => {
    const mirrors = `
      const withAuth = () => hono.use('/a', authMiddleware(auth))
      const withoutAuth = () => hono.use('/a', requireAdminTier(app))`
    expect(pathsOf(mirrors)).toEqual(['/a'])
  })
})

describe('scanSessionReaders: how a path is named', () => {
  test('a computed path is named by its source text, and gated under the same text', () => {
    expect(pathsOf('forms.map((form) => hono.use(form.path, authMiddleware(auth)))')).toEqual([
      'form.path',
    ])
    expect(
      pathsOf(
        'P.reduce((acc, path) => acc.use(path, authMiddleware(auth)).use(path, requireAuth()), h)'
      )
    ).toEqual([])
  })

  test('a registration naming no path runs on every one', () => {
    expect(pathsOf('hono.use(authMiddleware(auth))')).toEqual(['*'])
  })
})

describe('scanSessionReaders: every reference is followed or reported', () => {
  test('follows a wrapper, a local name and a renamed import', () => {
    expect(pathsOf("hono.use('/a', unlessEmbedded(authMiddleware(auth)))")).toEqual(['/a'])
    expect(
      pathsOf("const read = authMiddleware(auth); hono.use('/b', (c, next) => read(c, next))")
    ).toEqual(['/b'])
    expect(
      pathsOf("import { authMiddleware as session } from './auth'\nhono.use('/c', session(auth))")
    ).toEqual(['/c'])
  })

  test.each([
    ['an exported value', 'export const read = authMiddleware(auth)'],
    ['an exported function', 'export function read() { return authMiddleware(auth) }'],
    ['a re-export', "export { authMiddleware } from './auth'"],
    ['a call that registers nothing', 'install(authMiddleware(auth))'],
  ])('reports %s as unplaced', (_, source) => {
    expect(scan(source).unplaced).toHaveLength(1)
    expect(scan(source).registrations).toBe(0)
  })

  test('the declaration, an import and a mention in prose are not references', () => {
    const source = `import { authMiddleware } from './auth'
      /** authMiddleware(auth) attaches the session. */
      export function authMiddleware(auth) { return auth }`
    expect(scan(source)).toEqual({ registrations: 0, selfGated: [], unplaced: [] })
  })
})

describe('findSessionWrites', () => {
  test('finds a session put on the context and not one taken off it', () => {
    const sf = parseModule(
      '/x/a.ts',
      "c.set('session', found); c.set('session', undefined); c.set('userRole', role)"
    )
    expect(findSessionWrites(sf, 'a.ts').map(({ path }) => path)).toEqual([
      "c.set('session', found)",
    ])
  })
})

describe('comparePrefixes', () => {
  const modules = [
    ['a.ts', parseModule('/x/a.ts', "hono.use('/a', authMiddleware(auth))")],
    ['b.ts', parseModule('/x/b.ts', "c.set('session', found)")],
  ] as const
  const writers = new Map([['b.ts', 'the reader']])

  test('is silent when every prefix and every writer has its row', () => {
    const review = comparePrefixes(modules, new Map([['/a', 'a reason']]), writers)
    expect(review).toEqual({ report: undefined, prefixes: 1, registrations: 1, files: 1 })
  })

  test('names a prefix without a reason, with its file and line', () => {
    expect(comparePrefixes(modules, new Map(), writers).report).toContain('a.ts:1  /a')
  })

  test('names a row whose prefix is registered no more', () => {
    const reasons = new Map([
      ['/a', 'a reason'],
      ['/gone', 'a reason'],
    ])
    expect(comparePrefixes(modules, reasons, writers).report).toContain('    /gone')
  })

  test('names a module writing a session with no row, and a row whose module writes none', () => {
    const report = comparePrefixes(
      modules,
      new Map([['/a', 'a reason']]),
      new Map([['c.ts', 'nobody']])
    ).report
    expect(report).toContain('b.ts:1')
    expect(report).toContain('    c.ts')
  })
})

describe('reviewSelfGatedPrefixes', () => {
  test('THROWS over a tree it reads no registration in', () => {
    expect(() => reviewSelfGatedPrefixes([])).toThrow(FloorViolation)
  })
})
