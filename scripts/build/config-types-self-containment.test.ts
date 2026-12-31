/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit coverage for the self-containment of the emitted config-type
 * declaration: the module-reference inlining (the fix) and the specifier scan
 * (the guard). The compiler-API halves run inside `build-types.ts` itself.
 */

import { win32 } from 'node:path'
import { describe, expect, test } from 'bun:test'
import ts from 'typescript'
import {
  findModuleReferences,
  findUnresolvedSpecifiers,
  inlineModuleReferences,
  typeCheckDeclaration,
  withVirtualFiles,
} from './config-types-self-containment'
import type { ExpandedReference, ModuleReference } from './config-types-self-containment'

describe('findModuleReferences', () => {
  test('reads both the path-alias and the relative spelling', () => {
    const text =
      '{ a: import("@/domain/models/app").FileRef; b: import("./domain/x").Node | undefined }'
    expect(findModuleReferences(text)).toEqual([
      { specifier: '@/domain/models/app', name: 'FileRef' },
      { specifier: './domain/x', name: 'Node' },
    ])
  })
})

/** A fake compiler half: one body per name, keyed by the file it "lives" in. */
const expandFrom =
  (bodies: Readonly<Record<string, string>>, file = 'shared.ts') =>
  (reference: ModuleReference): ExpandedReference => {
    const body = bodies[reference.name]
    if (body === undefined) throw new Error(`unknown ${reference.name}`)
    return { identity: `${file}#${reference.name}`, body }
  }

/** A fake compiler half where every specifier is its own declaration. */
const expandPerSpecifier = (reference: ModuleReference): ExpandedReference => ({
  identity: `${reference.specifier}#${reference.name}`,
  body: 'string',
})

describe('inlineModuleReferences', () => {
  test('hoists a referenced type and rewrites the reference to its bare name', () => {
    const result = inlineModuleReferences(
      ['{ readonly output: import("@/domain/models/app").DocumentOutput }'],
      expandFrom({ DocumentOutput: '{ readonly filename: string }' }),
      new Set(['AppConfig'])
    )
    expect(result.texts).toEqual(['{ readonly output: DocumentOutput }'])
    expect(result.declarations).toEqual([
      { name: 'DocumentOutput', body: '{ readonly filename: string }' },
    ])
  })

  test('follows references transitively and terminates on a recursive type', () => {
    const result = inlineModuleReferences(
      ['{ readonly when: import("./domain/a").Condition }'],
      expandFrom({
        Condition:
          '{ readonly all?: ReadonlyArray<import("./domain/a").Condition>; readonly field: import("@/domain/b").Field }',
        Field: 'string',
      }),
      new Set()
    )
    expect(result.declarations.map((d) => d.name)).toEqual(['Condition', 'Field'])
    expect(result.declarations[0]?.body).toBe(
      '{ readonly all?: ReadonlyArray<Condition>; readonly field: Field }'
    )
    expect(result.texts.concat(result.declarations.map((d) => d.body)).join('')).not.toContain(
      'import('
    )
  })

  test('treats two spellings of one declaration as one type', () => {
    const result = inlineModuleReferences(
      ['{ a: import("@/domain/models/app").FileRef; b: import("./domain/files").FileRef }'],
      expandFrom({ FileRef: 'string' }),
      new Set()
    )
    expect(result.texts).toEqual(['{ a: FileRef; b: FileRef }'])
    expect(result.declarations).toHaveLength(1)
  })

  test('REFUSES two different declarations that share a name', () => {
    expect(() =>
      inlineModuleReferences(
        ['{ a: import("./x").Node; b: import("./y").Node }'],
        expandPerSpecifier,
        new Set()
      )
    ).toThrow(/two different types share the name/)
  })

  test('REFUSES a referenced type that collides with an exported name', () => {
    expect(() =>
      inlineModuleReferences(
        ['{ a: import("./x").AppConfig }'],
        expandFrom({ AppConfig: 'string' }),
        new Set(['AppConfig'])
      )
    ).toThrow(/already exports a type by that name/)
  })

  test('rewrites a reference to one of its own exports to the bare name, without hoisting it', () => {
    const expand = expandFrom({ AutomationConfig: '{ readonly name: string }' })
    const identity = expand({ specifier: './index', name: 'AutomationConfig' }).identity
    const result = inlineModuleReferences(
      ['{ readonly automations?: ReadonlyArray<import("./index").AutomationConfig> }'],
      expand,
      new Set(['AppConfig', 'AutomationConfig']),
      new Map([['AutomationConfig', identity]])
    )
    expect(result.texts).toEqual(['{ readonly automations?: ReadonlyArray<AutomationConfig> }'])
    expect(result.declarations).toEqual([])
  })

  test('still REFUSES a same-named type that is not the export itself', () => {
    expect(() =>
      inlineModuleReferences(
        ['{ a: import("./x").AutomationConfig }'],
        expandPerSpecifier,
        new Set(['AutomationConfig']),
        new Map([['AutomationConfig', './index#AutomationConfig']])
      )
    ).toThrow(/already exports a type by that name/)
  })

  test('REFUSES a generic reference, which no single alias can stand for', () => {
    expect(() =>
      inlineModuleReferences(
        ['{ a: import("./x").Box<string> }'],
        expandFrom({ Box: '{ v: unknown }' }),
        new Set()
      )
    ).toThrow(/generic reference/)
  })

  test('is a no-op on text that references nothing', () => {
    expect(inlineModuleReferences(['{ a: string }'], expandFrom({}), new Set())).toEqual({
      texts: ['{ a: string }'],
      declarations: [],
    })
  })
})

describe('findUnresolvedSpecifiers', () => {
  test('flags the 0.33.0 defect — an import type through the @/ path alias', () => {
    expect(
      findUnresolvedSpecifiers('export type A = { f: import("@/domain/models/app").FileRef }')
    ).toContain('import("@/domain/models/app")')
  })

  test('flags a relative import type, which resolves to nothing beside sovrium.d.ts', () => {
    expect(findUnresolvedSpecifiers('type A = import("./domain/x").Node')).toHaveLength(1)
  })

  test('flags an import or re-export clause', () => {
    expect(findUnresolvedSpecifiers("import type { X } from 'effect'\ntype A = X")).toHaveLength(1)
    expect(findUnresolvedSpecifiers('export { X } from "./x"')).toHaveLength(1)
  })

  test('accepts a self-contained declaration', () => {
    expect(
      findUnresolvedSpecifiers('export type FileRef = string\nexport type A = { f: FileRef }')
    ).toEqual([])
  })
})

/**
 * A Windows path, as `node:path` builds it there: drive letter and backslashes.
 * The compiler normalises every root file name to forward slashes before it
 * asks its host for the file, so a virtual file keyed by the backslash spelling
 * is never found — the release build of the config types died on exactly that.
 */
const WINDOWS_SCRATCH = 'C:\\a\\sovrium\\tmp'

describe('typeCheckDeclaration', () => {
  const declaration =
    'export type AppConfig = { readonly name: string }\nexport type CodeContext = {}'

  test('a self-contained declaration reports nothing', () => {
    expect(typeCheckDeclaration(declaration, '/repo/tmp')).toEqual([])
  })

  test('finds its virtual files under a Windows scratch directory', () => {
    expect(typeCheckDeclaration(declaration, WINDOWS_SCRATCH)).toEqual([])
  })

  test('still reports a real error under a Windows scratch directory', () => {
    const broken = `${declaration}\nexport type Broken = MissingName`
    expect(typeCheckDeclaration(broken, WINDOWS_SCRATCH).join('\n')).toContain('MissingName')
  })
})

describe('withVirtualFiles', () => {
  const options: ts.CompilerOptions = { noLib: true, types: [] }
  /** The print-scope module of `build-types.ts`, named the way `join` names it on Windows. */
  const scope = win32.join('D:\\a\\sovrium\\sovrium', 'src', '__config-types-print-scope__.ts')

  test('serves a backslash-named root file the compiler asks for with forward slashes', () => {
    const { host } = withVirtualFiles(
      ts.createCompilerHost(options),
      new Map([[scope, 'export {}\n']])
    )
    const program = ts.createProgram([scope], options, host)
    expect(program.getSourceFile(scope)).toBeDefined()
    // TS6053 is "File not found" — what a missed lookup reports (noLib's global-type noise aside).
    expect(ts.getPreEmitDiagnostics(program).map((d) => d.code)).not.toContain(6053)
  })

  test('answers fileExists, readFile and isVirtual in either spelling', () => {
    const { host, isVirtual } = withVirtualFiles(
      ts.createCompilerHost(options),
      new Map([[scope, 'export {}\n']])
    )
    const slashed = scope.replace(/\\/g, '/')
    expect(host.fileExists(slashed)).toBe(true)
    expect(host.readFile(slashed)).toBe('export {}\n')
    expect(isVirtual(slashed)).toBe(true)
    expect(isVirtual(scope)).toBe(true)
    expect(isVirtual('D:/a/sovrium/sovrium/src/index.ts')).toBe(false)
  })

  test('answers a MIXED-separator spelling of the same file', () => {
    const { isVirtual } = withVirtualFiles(
      ts.createCompilerHost(options),
      new Map([[scope, 'export {}\n']])
    )
    expect(isVirtual('D:\\a/sovrium\\sovrium/src\\__config-types-print-scope__.ts')).toBe(true)
  })

  test('folds case only where the host file system does', () => {
    const base = ts.createCompilerHost(options)
    const insensitive = withVirtualFiles(
      { ...base, useCaseSensitiveFileNames: () => false },
      new Map([[scope, '']])
    )
    const sensitive = withVirtualFiles(
      { ...base, useCaseSensitiveFileNames: () => true },
      new Map([[scope, '']])
    )
    expect(insensitive.isVirtual(scope.toUpperCase())).toBe(true)
    expect(sensitive.isVirtual(scope.toUpperCase())).toBe(false)
  })
})
