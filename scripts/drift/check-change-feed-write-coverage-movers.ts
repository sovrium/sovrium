/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Change Feed Write Coverage — which modules move a write generation.
 *
 * The census (`check-change-feed-write-coverage.ts`) needs to know whether a
 * module moves its tables' write generation. A primitive call says so directly;
 * a call to a function that wraps one (the erasure's `announceErasedTables`)
 * says so only through the module that exports it. This file resolves that
 * second case by import, never by the wrapper's name, so a rename does not
 * silently turn a covered writer into a finding or the reverse.
 */

import { resolveImportSpecifier } from '../lib/ts-ast-reader'

/**
 * A call to a write-generation PRIMITIVE. A function that wraps one is not
 * named here: it is derived from the corpus ({@link bumpingExports}).
 */
const BUMPS = /\bbumpWriteGenerations\s*\(|\bWriteGenerations\b[\s\S]*\.bump\s*\(/

/** Whether a module's code moves a write generation. */
export const bumpsGeneration = (code: string): boolean => BUMPS.test(code)

const NAMED_IMPORT = /(?:^|\n)\s*import\s+(type\s+)?\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g

/** A value binding a module imports by name: `import { imported as local } from 'specifier'`. */
export interface NamedImport {
  readonly imported: string
  readonly local: string
  readonly specifier: string
}

/** The value bindings a module imports by name (type-only imports left out). */
export const namedImports = (code: string): readonly NamedImport[] =>
  [...code.matchAll(NAMED_IMPORT)]
    .filter((match) => match[1] === undefined)
    .flatMap((match) =>
      (match[2] ?? '')
        .split(',')
        .map((part) => part.trim())
        .filter((part) => part !== '' && !part.startsWith('type '))
        .map((part) => {
          const [imported = '', local] = part.split(/\s+as\s+/)
          return { imported, local: local ?? imported, specifier: match[3] ?? '' }
        })
    )

const EXPORTED_FUNCTION =
  /(?:^|\n)export\s+(?:const\s+([A-Za-z_$][\w$]*)\s*=|(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*))/g

/** Each exported `const` or `function` of a module with its text, up to the next top-level export. */
export const exportedDeclarations = (code: string): ReadonlyMap<string, string> => {
  const matches = [...code.matchAll(EXPORTED_FUNCTION)]
  return new Map(
    matches.map((match, index) => [
      match[1] ?? match[2] ?? '',
      code.slice(match.index, matches[index + 1]?.index ?? code.length),
    ])
  )
}

const CALLED_NAME = /(?<![\w$.])([A-Za-z_$][\w$]*)\s*\(/g

/** Whether `code` calls `name` as a bare function (a method call `x.name(` is not one). */
const calls = (code: string, name: string): boolean =>
  [...code.matchAll(CALLED_NAME)].some((match) => match[1] === name)

/**
 * The functions each module exports that move a write generation: one whose
 * declaration calls a primitive ({@link bumpsGeneration}) or a sibling export
 * that does, in a module that calls the primitive itself. The erasure's
 * `announceErasedTables` calls `announceErasedTableNames`, which calls
 * `bumpWriteGenerations`, all in `account-purge-generations.ts`.
 *
 * ONE hop, deliberately: a function that calls such a wrapper from another
 * module is not itself a wrapper. Propagated through callers, the derivation
 * reaches the server's composition modules (`server.ts` "moves the generation"
 * because it starts a sweep that does), and the closure of a covering module is
 * then the whole tree, which covers every writer by accident.
 */
export const bumpingExports = (
  modules: ReadonlyMap<string, string>
): ReadonlyMap<string, ReadonlySet<string>> =>
  new Map(
    [...modules]
      .filter(([, code]) => bumpsGeneration(code))
      .map(([path, code]) => {
        const declarations = exportedDeclarations(code)
        const own = new Set<string>()
        for (let changed = true; changed;) {
          changed = false
          for (const [name, body] of declarations) {
            if (own.has(name)) continue
            if (bumpsGeneration(body) || [...own].some((sibling) => calls(body, sibling))) {
              own.add(name)
              changed = true
            }
          }
        }
        return [path, own] as const
      })
      .filter(([, own]) => own.size > 0)
  )

/**
 * The modules that move a write generation: a primitive call, or a call to a
 * function {@link bumpingExports} placed in a module of
 * the census's `GENERATION_WRAPPER_MODULES`, resolved through the import that brings
 * it in. The second set is the part resolved by import, reported apart so a
 * dead derivation is seen.
 */
export const generationMovers = (
  modules: ReadonlyMap<string, string>,
  isWrapperModule: (path: string) => boolean
): { readonly all: ReadonlySet<string>; readonly throughImport: ReadonlySet<string> } => {
  const has = (path: string): boolean => modules.has(path)
  const wrappers = new Map([...bumpingExports(modules)].filter(([path]) => isWrapperModule(path)))
  const throughImport = new Set(
    [...modules]
      .filter(([path, code]) =>
        namedImports(code).some((binding) => {
          const from = resolveImportSpecifier(path, binding.specifier, has)
          return (
            from !== undefined &&
            (wrappers.get(from)?.has(binding.imported) ?? false) &&
            calls(code, binding.local)
          )
        })
      )
      .map(([path]) => path)
  )
  const direct = [...modules].filter(([, code]) => bumpsGeneration(code)).map(([path]) => path)
  return { all: new Set([...direct, ...throughImport]), throughImport }
}
