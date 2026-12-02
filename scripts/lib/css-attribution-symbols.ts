/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The SYMBOL walk behind CSS attribution ([internal ref] D3).
 *
 * The first attribution walked MODULES: a file reached by a type carried every
 * class it held into that type's group, and every module it imported came
 * along. That over-approximates wherever one module serves several callers,
 * and in a renderer tree that is almost everywhere: the page shell reached 460
 * files, the `container` registry entry carried `sidebar`, `card` and
 * `timeline` with it because they share `structural-components.tsx`, and a
 * namespace import of the `elements/` barrel reached every element renderer.
 * Seventy-four per cent of the kept classes landed in CORE that way.
 *
 * This module walks top-level DECLARATIONS instead, the way a tree shaker does:
 *
 *   - A UNIT is one top-level declaration of a module (`file#name`), the
 *     module's top-level statements that execute on load (`file#~always`), one
 *     carved registry entry (`file#@key@pos`, see {@link carve}), or the
 *     RESIDUAL (`file#~residual`): every class-shaped token of the file found
 *     in no other unit — comments, import lines — which no renderer can emit.
 *   - A unit DEPENDS on the units its text names: a local declaration by its
 *     identifier, an imported binding through the exporting module (barrels
 *     and `export *` followed to the declaring module), a namespace import
 *     through the members actually read off it (`Renderers.renderHTMLElement`),
 *     a dynamic `import('…')` as the whole target module, and the module's own
 *     `~always` statements and side-effect imports.
 *   - Property NAMES (`a.name`, `{ name: … }`) are not references: only the
 *     object expression and the initializer are read.
 *
 * Over-approximations kept on purpose (a missed class is a visible regression,
 * an extra one costs bytes): an identifier that merely shares a top-level
 * name is a reference; a namespace import used bare is the whole module; an
 * export that cannot be resolved is the whole module; a type-only reference is
 * a reference.
 */

import { existsSync, readFileSync, statSync } from 'node:fs'
import { extname } from 'node:path'
import { Scanner } from '@tailwindcss/oxide'
import ts from 'typescript'
import { toPosixPath } from './posix-path'
import { parseModule, resolveImportSpecifier, unwrapExpression } from './ts-ast-reader'

// =============================================================================
// Parsing — one SourceFile per path, shared with the registry readers
// =============================================================================

const sourceFileCache = new Map<string, ts.SourceFile>()

/** Parse `rawPath` once; node identity across readers depends on the cache. */
export const parseFile = (rawPath: string): ts.SourceFile => {
  const path = toPosixPath(rawPath)
  const cached = sourceFileCache.get(path)
  if (cached) return cached
  const sf = parseModule(path, readFileSync(path, 'utf8'))
  sourceFileCache.set(path, sf)
  return sf
}

const isFile = (path: string): boolean => existsSync(path) && statSync(path).isFile()

/** An import specifier resolved to a POSIX key inside the repository, or undefined. */
export const resolveImport = (fromFile: string, specifier: string): string | undefined => {
  const target = resolveImportSpecifier(fromFile, specifier, isFile)
  return target === undefined ? undefined : toPosixPath(target)
}

// =============================================================================
// Module symbol tables
// =============================================================================

interface ImportBinding {
  readonly module: string
  /** The exported name, `default`, or `*` for a namespace import. */
  readonly name: string
}

export interface ModuleSymbols {
  readonly path: string
  readonly sf: ts.SourceFile
  /** Top-level declaration name → the node(s) declaring it. */
  readonly decls: ReadonlyMap<string, readonly ts.Node[]>
  readonly imports: ReadonlyMap<string, ImportBinding>
  /** Exported name → the local name it exports. */
  readonly exportsLocal: ReadonlyMap<string, string>
  /** Exported name → the binding it re-exports from another module. */
  readonly reexports: ReadonlyMap<string, ImportBinding>
  readonly stars: readonly string[]
  /** Top-level statements that run on load and declare nothing. */
  readonly always: readonly ts.Node[]
  readonly sideEffects: readonly string[]
}

const hasModifier = (node: ts.Node, kind: ts.SyntaxKind): boolean =>
  ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((m) => m.kind === kind)

const bindingNames = (name: ts.BindingName): readonly string[] =>
  ts.isIdentifier(name)
    ? [name.text]
    : name.elements.flatMap((element) =>
        ts.isOmittedExpression(element) ? [] : bindingNames(element.name)
      )

const symbolsCache = new Map<string, ModuleSymbols>()

/** The symbol table of one module, parsed once. */
export const moduleSymbols = (rawPath: string): ModuleSymbols => {
  const path = toPosixPath(rawPath)
  const cached = symbolsCache.get(path)
  if (cached) return cached
  const sf = parseFile(path)
  const decls = new Map<string, ts.Node[]>()
  const imports = new Map<string, ImportBinding>()
  const exportsLocal = new Map<string, string>()
  const reexports = new Map<string, ImportBinding>()
  const stars: string[] = []
  const always: ts.Node[] = []
  const sideEffects: string[] = []
  const declare = (name: string, node: ts.Node, exported: boolean): void => {
    decls.set(name, [...(decls.get(name) ?? []), node])
    if (exported) exportsLocal.set(name, name)
  }
  for (const statement of sf.statements) {
    const exported = hasModifier(statement, ts.SyntaxKind.ExportKeyword)
    if (ts.isImportDeclaration(statement)) {
      if (!ts.isStringLiteralLike(statement.moduleSpecifier)) continue
      const module = resolveImport(path, statement.moduleSpecifier.text)
      if (module === undefined) continue
      const clause = statement.importClause
      if (clause === undefined) {
        sideEffects.push(module)
        continue
      }
      if (clause.isTypeOnly) continue
      if (clause.name) imports.set(clause.name.text, { module, name: 'default' })
      const named = clause.namedBindings
      if (named && ts.isNamespaceImport(named)) imports.set(named.name.text, { module, name: '*' })
      if (named && ts.isNamedImports(named)) {
        for (const element of named.elements) {
          if (element.isTypeOnly) continue
          const name = (element.propertyName ?? element.name).text
          imports.set(element.name.text, { module, name })
        }
      }
    } else if (ts.isExportDeclaration(statement)) {
      if (statement.isTypeOnly) continue
      const from =
        statement.moduleSpecifier && ts.isStringLiteralLike(statement.moduleSpecifier)
          ? resolveImport(path, statement.moduleSpecifier.text)
          : undefined
      const clause = statement.exportClause
      if (statement.moduleSpecifier !== undefined) {
        if (from === undefined) continue
        if (clause === undefined) stars.push(from)
        else if (ts.isNamespaceExport(clause)) {
          reexports.set(clause.name.text, { module: from, name: '*' })
        } else {
          for (const element of clause.elements) {
            if (element.isTypeOnly) continue
            const name = (element.propertyName ?? element.name).text
            reexports.set(element.name.text, { module: from, name })
          }
        }
      } else if (clause && ts.isNamedExports(clause)) {
        for (const element of clause.elements) {
          exportsLocal.set(element.name.text, (element.propertyName ?? element.name).text)
        }
      }
    } else if (ts.isExportAssignment(statement)) {
      declare('default', statement, true)
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        for (const name of bindingNames(declaration.name)) declare(name, declaration, exported)
      }
    } else if (
      ts.isFunctionDeclaration(statement) ||
      ts.isClassDeclaration(statement) ||
      ts.isEnumDeclaration(statement) ||
      ts.isInterfaceDeclaration(statement) ||
      ts.isTypeAliasDeclaration(statement) ||
      ts.isModuleDeclaration(statement)
    ) {
      const name =
        statement.name && ts.isIdentifier(statement.name) ? statement.name.text : undefined
      const isDefault = hasModifier(statement, ts.SyntaxKind.DefaultKeyword)
      if (name !== undefined) declare(name, statement, exported && !isDefault)
      if (isDefault) {
        if (name === undefined) declare('default', statement, true)
        else exportsLocal.set('default', name)
      }
    } else if (!ts.isImportEqualsDeclaration(statement) && !ts.isEmptyStatement(statement)) {
      always.push(statement)
    }
  }
  const symbols: ModuleSymbols = {
    path,
    sf,
    decls,
    imports,
    exportsLocal,
    reexports,
    stars,
    always,
    sideEffects,
  }
  symbolsCache.set(path, symbols)
  return symbols
}

// =============================================================================
// References
// =============================================================================

/** A unit of a module: a declaration name, `~always`, `@key@pos`, or `*` for all of them. */
export interface SymbolRef {
  readonly module: string
  readonly name: string
}

export const WHOLE = '*'
export const ALWAYS = '~always'
export const RESIDUAL = '~residual'

export const unitKey = (ref: SymbolRef): string => `${ref.module}#${ref.name}`

/**
 * Where `name`, exported by `module`, is declared: a declaration of some
 * module, or that module WHOLE when the chain cannot be followed.
 */
export const resolveExport = (
  module: string,
  name: string,
  inModule: (path: string) => boolean,
  seen: Set<string> = new Set()
): SymbolRef => {
  const whole = { module, name: WHOLE }
  if (name === WHOLE || !inModule(module) || seen.has(`${module}#${name}`)) return whole
  seen.add(`${module}#${name}`)
  const symbols = moduleSymbols(module)
  const local = symbols.exportsLocal.get(name)
  if (local !== undefined) return resolveLocal(symbols, local, inModule, seen) ?? whole
  const reexport = symbols.reexports.get(name)
  if (reexport !== undefined) return resolveExport(reexport.module, reexport.name, inModule, seen)
  if (name !== 'default') {
    for (const star of symbols.stars) {
      if (!inModule(star)) continue
      const found = resolveExport(star, name, inModule, seen)
      if (found.name !== WHOLE) return found
    }
  }
  return whole
}

/** A name used inside `symbols`' module: its own declaration, or what the import binds. */
const resolveLocal = (
  symbols: ModuleSymbols,
  name: string,
  inModule: (path: string) => boolean,
  seen: Set<string> = new Set()
): SymbolRef | undefined => {
  if (symbols.decls.has(name)) return { module: symbols.path, name }
  const binding = symbols.imports.get(name)
  if (binding === undefined) return undefined
  return resolveExport(binding.module, binding.name, inModule, seen)
}

interface Scan {
  readonly names: Set<string>
  /** Namespace-or-object identifier → the member names read off it. */
  readonly members: Map<string, Set<string>>
  /** Identifiers used other than as the object of a member read. */
  readonly bare: Set<string>
  readonly dynamicImports: Set<string>
}

/** Every reference inside `nodes`, skipping the subtrees in `carved`. */
const scanReferences = (
  sf: ts.SourceFile,
  nodes: readonly ts.Node[],
  carved: ReadonlySet<ts.Node>
): Scan => {
  const scan: Scan = {
    names: new Set(),
    members: new Map(),
    bare: new Set(),
    dynamicImports: new Set(),
  }
  const visit = (node: ts.Node, root = false): void => {
    if (!root && carved.has(node)) return
    if (ts.isPropertyAccessExpression(node)) {
      const object = unwrapExpression(node.expression)
      if (ts.isIdentifier(object)) {
        scan.names.add(object.text)
        const set = scan.members.get(object.text) ?? new Set<string>()
        set.add(node.name.text)
        scan.members.set(object.text, set)
        return
      }
      visit(node.expression)
      return
    }
    if (ts.isPropertyAssignment(node)) {
      if (ts.isComputedPropertyName(node.name)) visit(node.name)
      visit(node.initializer)
      return
    }
    if (ts.isIdentifier(node)) {
      scan.names.add(node.text)
      scan.bare.add(node.text)
      return
    }
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [specifier] = node.arguments
      const target =
        specifier && ts.isStringLiteralLike(specifier)
          ? resolveImport(sf.fileName, specifier.text)
          : undefined
      if (target !== undefined) scan.dynamicImports.add(target)
    }
    ts.forEachChild(node, (child) => visit(child))
  }
  for (const node of nodes) visit(node, true)
  return scan
}

/** The units `nodes` (inside `symbols`' module) depend on. */
export const dependenciesOf = (
  symbols: ModuleSymbols,
  nodes: readonly ts.Node[],
  carved: ReadonlySet<ts.Node>,
  inModule: (path: string) => boolean
): readonly SymbolRef[] => {
  const scan = scanReferences(symbols.sf, nodes, carved)
  const refs: SymbolRef[] = []
  for (const name of scan.names) {
    if (symbols.decls.has(name)) {
      refs.push({ module: symbols.path, name })
      continue
    }
    const binding = symbols.imports.get(name)
    if (binding === undefined) continue
    if (binding.name !== WHOLE) {
      refs.push(resolveExport(binding.module, binding.name, inModule))
      continue
    }
    if (scan.bare.has(name)) refs.push({ module: binding.module, name: WHOLE })
    for (const member of scan.members.get(name) ?? []) {
      refs.push(resolveExport(binding.module, member, inModule))
    }
  }
  for (const module of scan.dynamicImports) refs.push({ module, name: WHOLE })
  for (const module of symbols.sideEffects) refs.push({ module, name: WHOLE })
  if (symbols.always.length > 0) refs.push({ module: symbols.path, name: ALWAYS })
  return refs
}

// =============================================================================
// Units — the nodes and the text each one covers
// =============================================================================

/** A carved registry entry: its property node, the module holding it, its key. */
export interface CarvedEntry {
  readonly key: string
  readonly module: string
  readonly node: ts.Node
}

export const carvedName = (entry: CarvedEntry): string => `@${entry.key}@${entry.node.pos}`

export interface UnitIndex {
  /** The nodes of a unit, by unit key. */
  readonly nodesOf: (ref: SymbolRef) => readonly ts.Node[]
  /** Every unit of a module (declarations, `~always`, carved entries), never `*`. */
  readonly unitsOf: (module: string) => readonly SymbolRef[]
  readonly carved: ReadonlySet<ts.Node>
}

/**
 * Index the units of every module, with the registry entries in `entries`
 * carved out of the declarations that hold them: the object literal behind
 * `structuralComponents` is one declaration, and without the carve a walk
 * reaching it (or a CORE root starting at it) would carry every renderer it
 * holds.
 */
export const indexUnits = (entries: readonly CarvedEntry[]): UnitIndex => {
  const carved = new Set(entries.map((entry) => entry.node))
  const byModule = new Map<string, CarvedEntry[]>()
  for (const entry of entries)
    byModule.set(entry.module, [...(byModule.get(entry.module) ?? []), entry])
  const nodesOf = (ref: SymbolRef): readonly ts.Node[] => {
    if (ref.name === ALWAYS) return moduleSymbols(ref.module).always
    if (ref.name.startsWith('@')) {
      const entry = (byModule.get(ref.module) ?? []).find((e) => carvedName(e) === ref.name)
      return entry === undefined ? [] : [entry.node]
    }
    return moduleSymbols(ref.module).decls.get(ref.name) ?? []
  }
  const unitsOf = (module: string): readonly SymbolRef[] => {
    const symbols = moduleSymbols(module)
    return [
      ...[...symbols.decls.keys()].map((name) => ({ module, name })),
      ...(symbols.always.length > 0 ? [{ module, name: ALWAYS }] : []),
      ...(byModule.get(module) ?? []).map((entry) => ({ module, name: carvedName(entry) })),
    ]
  }
  return { nodesOf, unitsOf, carved }
}

/** The source text of `nodes` with every carved subtree blanked (offsets kept). */
const textOf = (
  sf: ts.SourceFile,
  nodes: readonly ts.Node[],
  carved: ReadonlySet<ts.Node>
): string =>
  nodes
    .map((node) => {
      const start = node.getStart(sf)
      const chars = [...sf.text.slice(start, node.end)]
      const blank = (inner: ts.Node): void => {
        if (inner !== node && carved.has(inner)) {
          for (let i = inner.getStart(sf) - start; i < inner.end - start; i += 1) chars[i] = ' '
          return
        }
        ts.forEachChild(inner, blank)
      }
      blank(node)
      return chars.join('')
    })
    .join('\n')

const scanText = (content: string, path: string): readonly string[] =>
  new Scanner({ sources: [] }).scanFiles([{ content, extension: extname(path).slice(1) }])

/**
 * The candidates of every unit of `module`, plus its RESIDUAL: the tokens of
 * the whole-file scan (`fileCandidates`) found in no unit. The residual keeps
 * the union of a module's units equal to its file scan, so the generator's
 * invariant (`CORE ∪ CONSOLE ∪ groups` = the kept scan) holds unchanged.
 */
export interface UnitCandidates {
  readonly ref: SymbolRef
  readonly candidates: readonly string[]
}

export const unitCandidates = (
  module: string,
  fileCandidates: readonly string[],
  index: UnitIndex
): readonly UnitCandidates[] => {
  const { sf } = moduleSymbols(module)
  const covered = new Set<string>()
  const units = index.unitsOf(module).map((ref): UnitCandidates => {
    // Carved entries are blanked inside the declaration holding them; the
    // entry's own text is scanned once, as its own unit.
    const candidates = scanText(textOf(sf, index.nodesOf(ref), index.carved), module)
    for (const candidate of candidates) covered.add(candidate)
    return { ref, candidates }
  })
  const residual = fileCandidates.filter((candidate) => !covered.has(candidate))
  return [...units, { ref: { module, name: RESIDUAL }, candidates: residual }]
}

// =============================================================================
// The walk
// =============================================================================

export interface SymbolWalkOptions {
  readonly index: UnitIndex
  /** Whether a module is walked at all (presentation, not a stop file). */
  readonly walkable: (module: string) => boolean
  /** Whether a module may be parsed to follow an export chain (stop files included). */
  readonly resolvable: (module: string) => boolean
  /** Extra units a reference into `module`'s `name` reaches (the loader hubs). */
  readonly expand?: (ref: SymbolRef) => readonly SymbolRef[]
  /**
   * Unit keys the walk never enters, even from a root or a `*` reference: the
   * doors of a narrower feature, whose subtree that feature's own walk claims.
   */
  readonly stopUnits?: ReadonlySet<string>
}

/** Dependencies per unit, per index (they depend on its carve set). */
const depsMemo = new WeakMap<UnitIndex, Map<string, readonly SymbolRef[]>>()

/**
 * Every unit reachable from `roots`, by unit key. A `*` reference reaches every
 * unit of its module; a reference into a module that is not walkable reaches
 * nothing (its classes are attributed by the caller, as before).
 */
export const walkSymbols = (
  roots: readonly SymbolRef[],
  { index, walkable, resolvable, expand, stopUnits }: SymbolWalkOptions
): ReadonlySet<string> => {
  const memo = depsMemo.get(index) ?? new Map<string, readonly SymbolRef[]>()
  depsMemo.set(index, memo)
  const depsOf = (unit: SymbolRef): readonly SymbolRef[] => {
    const key = unitKey(unit)
    const cached = memo.get(key)
    if (cached) return cached
    const deps = dependenciesOf(
      moduleSymbols(unit.module),
      index.nodesOf(unit),
      index.carved,
      resolvable
    )
    memo.set(key, deps)
    return deps
  }
  const reached = new Set<string>()
  const queue: SymbolRef[] = []
  const push = (ref: SymbolRef): void => {
    for (const extra of expand?.(ref) ?? []) push(extra)
    if (!walkable(ref.module)) return
    const refs = ref.name === WHOLE ? index.unitsOf(ref.module) : [ref]
    for (const unit of refs) {
      const key = unitKey(unit)
      if (reached.has(key) || stopUnits?.has(key) === true) continue
      reached.add(key)
      queue.push(unit)
    }
  }
  for (const root of roots) push(root)
  while (queue.length > 0) {
    for (const dep of depsOf(queue.pop() as SymbolRef)) push(dep)
  }
  return reached
}
