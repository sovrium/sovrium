/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the fail-closed TypeScript-AST readers.
 *
 * The property under test is almost entirely the NEGATIVE one: every reader
 * must THROW when its named symbol is absent or has the wrong shape. A reader
 * that returned an empty value instead would let the drift check that depends
 * on it compare against nothing and report success, which is the exact failure
 * these readers exist to make impossible.
 */

import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import ts from 'typescript'
import {
  AstLookupError,
  collectComments,
  containsMethodCall,
  enclosingFunctionName,
  identifiersIn,
  lineOf,
  memberCalleeOf,
  moduleReferencesIn,
  parseModule,
  readConstStringArray,
  readObjectLiteralKeys,
  readStructMembers,
  resolveImportSpecifier,
  snippetOf,
  visitAll,
} from './ts-ast-reader'

const REPO_ROOT = join(import.meta.dir, '..', '..')
const at = (relativePath: string): string => join(REPO_ROOT, relativePath)

/** Parse an in-memory module at a path the import resolver can resolve. */
const parse = (relativePath: string, source: string): ts.SourceFile =>
  parseModule(at(relativePath), source)

/** The enclosing-function name at the first `.includes(` call in `source`. */
const nameAtIncludes = (source: string): string => {
  const sf = parse('src/x.ts', source)
  let found = '<not found>'
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && node.getText(sf).includes('.includes(')) {
      found = enclosingFunctionName(node)
      return
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return found
}

/** A two-file parsed set, for import resolution. */
const hasModule = (path: string): boolean =>
  path === at('src/domain/models/app/auth/permissions.ts') || path === at('src/a/index.ts')

// =============================================================================
// Fail-closed symbol lookups
// =============================================================================

describe('readConstStringArray', () => {
  test('parses the PERMISSION_OPS const array', () => {
    const sf = parse('src/ops.ts', `const PERMISSION_OPS = ['read', 'create', 'update'] as const\n`)
    expect(readConstStringArray(sf, 'PERMISSION_OPS')).toEqual(['read', 'create', 'update'])
  })

  test('tolerates double quotes and multi-line formatting', () => {
    const sf = parse('src/ops.ts', `const PERMISSION_OPS = [\n  "read",\n  'delete',\n] as const\n`)
    expect(readConstStringArray(sf, 'PERMISSION_OPS')).toEqual(['read', 'delete'])
  })

  test('THROWS when the const array is renamed — a miss is never success', () => {
    const sf = parse('src/ops.ts', `const OPS = ['read'] as const\n`)
    expect(() => readConstStringArray(sf, 'PERMISSION_OPS')).toThrow(AstLookupError)
  })

  test('THROWS when the const exists but holds no strings', () => {
    const sf = parse('src/ops.ts', `const PERMISSION_OPS = [] as const\n`)
    expect(() => readConstStringArray(sf, 'PERMISSION_OPS')).toThrow(AstLookupError)
  })
})

describe('readObjectLiteralKeys', () => {
  test('extracts dispatch-map keys', () => {
    const sf = parse(
      'src/guard.ts',
      `const BUCKET_ACTION_KIND = {\n  upload: 'write',\n  download: 'read',\n} as const\n`
    )
    expect(readObjectLiteralKeys(sf, 'BUCKET_ACTION_KIND')).toEqual(['upload', 'download'])
  })

  test('THROWS when the guard is renamed, rather than voiding the excuse it justifies', () => {
    const sf = parse('src/guard.ts', `const OTHER = { upload: 'write' } as const\n`)
    expect(() => readObjectLiteralKeys(sf, 'BUCKET_ACTION_KIND')).toThrow(AstLookupError)
  })
})

describe('readStructMembers', () => {
  test('reads members through a .pipe(Schema.annotations(…)) chain', () => {
    const sf = parse(
      'src/s.ts',
      `export const S = Schema.Struct({\n  read: Schema.optional(P),\n  create: P,\n}).pipe(Schema.annotations({ title: 'x' }))\n`
    )
    expect(readStructMembers(sf, 'S').map((m) => m.key)).toEqual(['read', 'create'])
  })

  test('reads members through a .annotations(…) chain (the form-access shape)', () => {
    const sf = parse(
      'src/s.ts',
      `export const S = Schema.Struct({\n  require: P,\n}).annotations({ identifier: 'x' })\n`
    )
    expect(readStructMembers(sf, 'S').map((m) => m.key)).toEqual(['require'])
  })

  // Effect 4 renamed `annotations` to `annotate`. Because CHAINED_SCHEMA_MODIFIERS
  // matches on the source-text NAME, that rename silently blinded this reader:
  // it stopped unwrapping the decorator chain on every migrated schema and
  // returned the un-unwrapped call, so `check-permission-evaluator-drift.ts`
  // compared against nothing while still reporting success. No gate catches
  // that — the drift check passes either way — so the guard has to be a test.
  test('reads members through a .annotate(…) chain (Effect 4 spelling)', () => {
    const sf = parse(
      'src/s.ts',
      `export const S = Schema.Struct({\n  require: P,\n}).annotate({ identifier: 'x' })\n`
    )
    expect(readStructMembers(sf, 'S').map((m) => m.key)).toEqual(['require'])
  })

  test('reads members through a .pipe(Schema.annotate(…)) chain (Effect 4 spelling)', () => {
    const sf = parse(
      'src/s.ts',
      `export const S = Schema.Struct({\n  read: Schema.optional(P),\n  create: P,\n}).pipe(Schema.annotate({ title: 'x' }))\n`
    )
    expect(readStructMembers(sf, 'S').map((m) => m.key)).toEqual(['read', 'create'])
  })

  test('THROWS when the struct is renamed (fail-loud signal)', () => {
    const sf = parse('src/s.ts', `export const Other = Schema.Struct({ read: P })\n`)
    expect(() => readStructMembers(sf, 'S')).toThrow(AstLookupError)
  })

  test('THROWS when the export exists but is not a Schema.Struct', () => {
    const sf = parse('src/s.ts', `export const S = Schema.Union(A, B)\n`)
    expect(() => readStructMembers(sf, 'S')).toThrow(AstLookupError)
  })
})

describe('subtree queries', () => {
  test('identifiersIn collects every name in a subtree', () => {
    const sf = parse('src/x.ts', `const v = Schema.optional(TablePermissionSchema)\n`)
    const names = identifiersIn(sf)
    expect(names.has('TablePermissionSchema')).toBe(true)
    expect(names.has('Schema')).toBe(true)
  })

  test('containsMethodCall finds a nested builder call', () => {
    const sf = parse('src/x.ts', `const v = Schema.optional(Schema.Struct({ read: P }))\n`)
    expect(containsMethodCall(sf, 'Struct')).toBe(true)
    expect(containsMethodCall(sf, 'Union')).toBe(false)
  })
})

describe('enclosingFunctionName', () => {
  test('names a function declaration', () => {
    expect(nameAtIncludes(`function gate(a, b) {\n  return a.includes(b)\n}\n`)).toBe('gate')
  })

  test('names an arrow function bound to a const', () => {
    expect(nameAtIncludes(`const gate = (a, b) => a.includes(b)\n`)).toBe('gate')
  })

  test('names an arrow function bound to an object property', () => {
    expect(nameAtIncludes(`const o = { gate: (a, b) => a.includes(b) }\n`)).toBe('gate')
  })

  test('falls back to module scope outside any function', () => {
    expect(nameAtIncludes(`const v = a.includes(b)\n`)).toBe('<module scope>')
  })
})

describe('lineOf / snippetOf', () => {
  test('report a 1-based line and the first source line only', () => {
    const sf = parse('src/x.ts', `const a = 1\nconst b = {\n  c: 2,\n}\n`)
    const declaration = sf.statements[1]
    expect(declaration).toBeDefined()
    expect(lineOf(sf, declaration as ts.Node)).toBe(2)
    expect(snippetOf(sf, declaration as ts.Node)).toBe('const b = {')
  })
})

describe('resolveImportSpecifier', () => {
  test('resolves the @/ alias to src/, adding the .ts extension', () => {
    expect(
      resolveImportSpecifier(at('src/x.ts'), '@/domain/models/app/auth/permissions', hasModule)
    ).toBe(at('src/domain/models/app/auth/permissions.ts'))
  })

  test('resolves a relative specifier to an index file', () => {
    expect(resolveImportSpecifier(at('src/b/x.ts'), '../a', hasModule)).toBe(at('src/a/index.ts'))
  })

  test('returns undefined for a bare package specifier — nothing outside the repo is parsed', () => {
    expect(resolveImportSpecifier(at('src/x.ts'), 'effect', hasModule)).toBeUndefined()
  })

  test('returns undefined when the target is not in the parsed set', () => {
    expect(resolveImportSpecifier(at('src/x.ts'), '@/does/not/exist', hasModule)).toBeUndefined()
  })
})

// =============================================================================
// Subtree walk, namespaced calls, module references
// =============================================================================

describe('visitAll', () => {
  test('visits the root first, then every descendant', () => {
    const sf = parseModule('probe.ts', 'const a = f(g(1))')
    const kinds: ts.SyntaxKind[] = []

    visitAll(sf, (node) => kinds.push(node.kind))

    expect(kinds[0]).toBe(ts.SyntaxKind.SourceFile)
    expect(kinds.filter((k) => k === ts.SyntaxKind.CallExpression)).toHaveLength(2)
  })
})

const calleesIn = (source: string): readonly string[] => {
  const found: string[] = []
  visitAll(parseModule('probe.ts', source), (node) => {
    const callee = memberCalleeOf(node)
    if (callee !== undefined) found.push(callee)
  })
  return found
}

describe('memberCalleeOf', () => {
  test('reports a namespaced call as `<namespace>.<method>`', () => {
    expect(calleesIn('Effect.gen(function* () {})')).toEqual(['Effect.gen'])
  })

  test('IGNORES a bare call, a deeper member chain, and an indexed call', () => {
    // The narrowness is the contract: this answers "which namespace API is
    // called here", so `a.b.c()` and `obj[k]()` are deliberately not matches.
    expect(calleesIn('plain()')).toEqual([])
    expect(calleesIn('a.b.c()')).toEqual([])
    expect(calleesIn('obj[key]()')).toEqual([])
  })

  test('finds the call at the head of a pipe chain as well as the chain call', () => {
    // Root-first order: the outer `.pipe(…)` call is visited before the
    // `Effect.succeed(1)` receiver nested inside it.
    expect(calleesIn('Effect.succeed(1).pipe(Effect.map(f))')).toEqual([
      'Effect.succeed',
      'Effect.map',
    ])
  })
})

describe('moduleReferencesIn', () => {
  test('reports import and `export … from` specifiers, tagged by kind', () => {
    const sf = parseModule(
      'probe.ts',
      [
        "import a from './a'",
        "import type { B } from './b'",
        "export { c } from './c'",
        'export const d = 1',
      ].join('\n')
    )

    expect(moduleReferencesIn(sf).map((r) => [r.kind, r.specifier])).toEqual([
      ['import', './a'],
      ['import', './b'],
      ['export', './c'],
    ])
  })

  test('a DYNAMIC import is deliberately not reported', () => {
    // "What does this file statically depend on" and "what can it reach at
    // runtime" are different questions; conflating them gives both the wrong
    // answer silently.
    const sf = parseModule('probe.ts', "const m = await import('./lazy')")

    expect(moduleReferencesIn(sf)).toEqual([])
  })
})

describe('parseModule — the dialect is the FILENAME, not a constant', () => {
  /**
   * The regression this directory paid for once.
   *
   * `parseModule` hardcoded `ScriptKind.TSX`, in which `<V>` opens a JSX
   * element. A generic arrow function in a `.ts` file therefore parsed as an
   * unclosed tag and the parser abandoned the rest of the module — silently,
   * because a truncated tree answers every query with "absent", which every
   * caller reads as "clean". Forty-two `.ts` files across `src/ scripts/
   * eslint/` were affected, three of them modules of the drift kit itself.
   */
  const GENERIC_ARROW = [
    'export const identity = <V>(value: V): V => value',
    'export const spanned = () => 1',
  ].join('\n')

  test('a generic arrow in a .ts file parses, and the module survives it', () => {
    const sf = parseModule('/repo/src/probe.ts', GENERIC_ARROW)

    // Both statements present: the second one is what a TSX parse loses.
    expect(sf.statements).toHaveLength(2)
    expect(identifiersIn(sf).has('spanned')).toBe(true)
  })

  test('the same source read as .tsx is a syntax error, and THROWS', () => {
    // The throw is the point: a truncated tree returned in silence would have the
    // caller report a smaller census as a clean run.
    expect(() => parseModule('/repo/src/probe.tsx', GENERIC_ARROW)).toThrow(/does not parse/)
  })

  test('a .tsx file with real JSX still parses as TSX', () => {
    const sf = parseModule('/repo/src/probe.tsx', 'export const El = () => <div>hi</div>')

    expect(sf.statements).toHaveLength(1)
  })

  test('the throw names the file, the dialect and the diagnostic count', () => {
    let message = ''
    try {
      parseModule('/repo/src/broken.ts', 'export const a = (')
    } catch (error) {
      message = error instanceof Error ? error.message : String(error)
    }

    expect(message).toContain('broken.ts')
    expect(message).toContain('read as TS')
    expect(message).toContain('syntax diagnostic(s)')
  })

  test('a .js file is read as JavaScript, and reports itself as such when it breaks', () => {
    // `read as JS` in the message is how a reader of a CI log learns which
    // dialect produced the diagnostic — the single most useful fact when the
    // cause is the dialect itself, as it was here.
    expect(() => parseModule('/repo/probe.js', 'const a = (')).toThrow(/read as JS/)
    expect(parseModule('/repo/probe.js', 'const a = 1').statements).toHaveLength(1)
  })
})

const comments = (text: string): readonly string[] =>
  collectComments(parseModule('sample.ts', text), text).map(({ pos, end }) => text.slice(pos, end))

describe('collectComments', () => {
  test('returns each comment once, in order, whatever node carries it', () => {
    expect(
      comments('// first\nconst a = 1 // trailing\n/** doc */\nfunction f() {\n  // inner\n}\n')
    ).toEqual(['// first', '// trailing', '/** doc */', '// inner'])
  })

  test('does not read a comment inside a string or a template', () => {
    expect(comments("const a = '// not one'\nconst b = `/* nor this */`\n")).toEqual([])
  })
})
