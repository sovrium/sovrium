/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Every INSERT the source makes into an engine table that carries an
 * organisation, and how it says whose the row is, for the `Organization Writer
 * Census` (`scripts/drift/check-organization-writer-census.ts`).
 *
 * Two forms are read: `….insert(table).values(row)` of Drizzle, and a template
 * or a string holding `INSERT INTO table (columns…)`. The table is followed
 * through the constants, selectors and naming helpers of the module, and the
 * row through its spreads, its conditions, a `.map(…)`, and the functions
 * building it, in this module or the one it is imported from. A name is looked
 * up in the scope it is written in, so two `values` of one module stay two.
 */

import ts from 'typescript'
import { parseModule, unwrapExpression, visitAll } from '../ts-ast-reader'
import {
  RUN_TIME_TABLE,
  calleeName,
  engineTablesNamedIn,
  engineTablesOfCall,
  importedNames,
  tableNamesOf,
  type DoorSource,
  type EngineNames,
  type ImportedName,
} from './organization-door-reach'
import { specifierCandidates } from './row-level-door-imports'

/** Where the helpers that say whose a row is are defined. */
export const FILING_MODULE = 'src/infrastructure/database/table-queries/statement/owned-rows.ts'

/** The helpers of {@link FILING_MODULE} a writer fills the column through. */
export const FILING_HELPERS: readonly string[] = [
  'organizationOfOwnedRow',
  'organizationBesideRecord',
  'organizationColumnSql',
]

/**
 * How one insert says whose its row is:
 *
 * - `helper`: through one of {@link FILING_HELPERS};
 * - `named`: it names the column itself, with a value it was given;
 * - `handed`: the whole row is given to it, so another module built it;
 * - `absent`: it names no organisation.
 */
export type Filing = 'helper' | 'named' | 'handed' | 'absent'

/** One insert, by the table it writes. */
export interface InsertSite {
  readonly table: string
  readonly filing: Filing
  readonly line: number
}

/** The inserts of one module. */
export interface ModuleInserts {
  readonly path: string
  readonly sites: readonly InsertSite[]
  /** Inserts whose table the source does not fix: an app table, or one handed in. */
  readonly unread: number
}

interface Module {
  readonly source: DoorSource
  readonly sf: ts.SourceFile
  readonly tables: ReadonlyMap<string, readonly string[]>
  readonly imports: ReadonlyMap<string, ImportedName>
}

/** A row or a function building one, in the module whose names it uses. */
interface Placed {
  readonly node: ts.Node
  readonly module: Module
}

const MAX_DEPTH = 20
const INSERT = /\.insert\(|INSERT\s+INTO\s/
const INSERT_INTO = /INSERT\s+INTO\s+$/
const INSERT_FIXED = /INSERT\s+INTO\s+("?\w+"?(?:\."?\w+"?)?)([^)]*)(\)?)/g

const camel = (column: string): string =>
  column.replace(/_(\w)/g, (_, letter: string) => letter.toUpperCase())

/** `system.x`, `system_x` or a bare `x`, as the engine's tables are keyed. */
const keyOf = (name: string): string => {
  const plain = name.replaceAll('"', '')
  if (plain.includes('.')) return plain
  const flat = /^(auth|system)_(.+)$/.exec(plain)
  return flat === null ? `public.${plain}` : `${flat[1]}.${flat[2]}`
}

const bindsName = (name: ts.BindingName, wanted: string): boolean =>
  ts.isIdentifier(name)
    ? name.text === wanted
    : name.elements.some(
        (element) => !ts.isOmittedExpression(element) && bindsName(element.name, wanted)
      )

const declaredAmong = (statements: readonly ts.Statement[], name: string): ts.Node | undefined => {
  for (const statement of statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name?.text === name) return statement
    if (!ts.isVariableStatement(statement)) continue
    const found = statement.declarationList.declarations.find((one) => bindsName(one.name, name))
    if (found !== undefined) return found.initializer
  }
  return undefined
}

/** What `name` stands for where `from` is written: its initialiser, `parameter`, or nothing here. */
export const lookUp = (from: ts.Node, name: string): ts.Node | 'parameter' | undefined => {
  for (let scope = from.parent; scope !== undefined; scope = scope.parent) {
    if (ts.isBlock(scope) || ts.isSourceFile(scope) || ts.isCaseOrDefaultClause(scope)) {
      const declared = declaredAmong([...scope.statements], name)
      if (declared !== undefined) return declared
    }
    if (ts.isFunctionLike(scope)) {
      if (scope.parameters.some((parameter) => bindsName(parameter.name, name))) return 'parameter'
    }
  }
  return undefined
}

/** What a function answers; an expression body, or each `return` of its own. */
const answersOf = (fn: ts.Node): readonly ts.Expression[] => {
  if (!ts.isFunctionLike(fn) || !('body' in fn) || fn.body === undefined) return []
  const body = fn.body as ts.ConciseBody
  if (!ts.isBlock(body)) return [body]
  const found: ts.Expression[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isFunctionLike(node)) return
    if (ts.isReturnStatement(node) && node.expression !== undefined) found.push(node.expression)
    ts.forEachChild(node, visit)
  }
  visit(body)
  return found
}

/** The strongest filing among several parts of one row. */
const strongest = (filings: readonly Filing[]): Filing =>
  (['helper', 'named', 'handed', 'absent'] as const).find((one) => filings.includes(one)) ??
  'absent'

const filingOfText = (text: string, column: string): Filing =>
  new RegExp(`\\b${column}\\b`).test(text) ? 'named' : 'absent'

/** Reads the modules it is given; `modules` parses each once. */
export const makeInsertReader = (sources: readonly DoorSource[], names: EngineNames) => {
  const byPath = new Map(sources.map((source) => [source.path, source]))
  const parsed = new Map<string, Module>()
  const moduleOf = (source: DoorSource): Module => {
    const known = parsed.get(source.path)
    if (known !== undefined) return known
    const sf = parseModule(source.path, source.text)
    const made = {
      ...{ source, sf, imports: importedNames(sf) },
      tables: tableNamesOf(source, sf, names),
    }
    parsed.set(source.path, made)
    return made
  }

  const isFilingHelper = (local: string, module: Module): boolean => {
    const imported = module.imports.get(local)
    return (
      imported !== undefined &&
      FILING_HELPERS.includes(imported.exported) &&
      (specifierCandidates(module.source.path, imported.specifier) ?? []).includes(FILING_MODULE)
    )
  }

  /** What an identifier stands for, in this module or the one exporting it. */
  const resolve = (name: ts.Identifier, module: Module): Placed | 'parameter' | undefined => {
    const here = lookUp(name, name.text)
    if (here === 'parameter') return here
    if (here !== undefined) return { node: here, module }
    const imported = module.imports.get(name.text)
    const home = (specifierCandidates(module.source.path, imported?.specifier ?? '') ?? [])
      .map((path) => byPath.get(path))
      .find((source) => source !== undefined)
    if (imported === undefined || home === undefined) return undefined
    const there = moduleOf(home)
    const declared = declaredAmong([...there.sf.statements], imported.exported)
    return declared === undefined ? undefined : { node: declared, module: there }
  }

  // --- the table ---------------------------------------------------------------

  const tablesNamed = (raw: ts.Node, module: Module, depth = 0): readonly string[] => {
    if (depth > MAX_DEPTH) return []
    const node = ts.isExpression(raw) ? unwrapExpression(raw) : raw
    if (ts.isIdentifier(node)) {
      const known = module.tables.get(node.text)
      if (known !== undefined) return known
      const placed = resolve(node, module)
      if (placed === undefined || placed === 'parameter') return []
      return tablesNamed(placed.node, placed.module, depth + 1)
    }
    if (ts.isCallExpression(node)) {
      const direct = engineTablesOfCall(node)
      if (direct.length > 0) return direct
      if (calleeName(node) === 'resolveDialectSchema') {
        return node.arguments.flatMap((argument) => tablesNamed(argument, module, depth + 1))
      }
      return tablesNamed(node.expression, module, depth + 1)
    }
    if (ts.isFunctionLike(node)) {
      return answersOf(node).flatMap((answer) => tablesNamed(answer, module, depth + 1))
    }
    if (ts.isConditionalExpression(node)) {
      return [node.whenTrue, node.whenFalse].flatMap((one) => tablesNamed(one, module, depth + 1))
    }
    return ts.isTaggedTemplateExpression(node) ? engineTablesNamedIn(node) : []
  }

  // --- the row, handed to Drizzle ------------------------------------------------

  const filingOfRow = (raw: ts.Node, module: Module, column: string, depth = 0): Filing => {
    if (depth > MAX_DEPTH) return 'absent'
    const node = ts.isExpression(raw) ? unwrapExpression(raw) : raw
    const further = (next: ts.Node, at: Module = module): Filing =>
      filingOfRow(next, at, column, depth + 1)
    if (ts.isObjectLiteralExpression(node)) {
      return strongest(
        node.properties.map((property): Filing => {
          if (ts.isSpreadAssignment(property)) return further(property.expression)
          const { name } = property
          return name !== undefined && ts.isIdentifier(name) && name.text === column
            ? 'named'
            : 'absent'
        })
      )
    }
    if (ts.isArrayLiteralExpression(node))
      return strongest(node.elements.map((one) => further(one)))
    if (ts.isSpreadElement(node)) return further(node.expression)
    if (ts.isConditionalExpression(node)) {
      return strongest([further(node.whenTrue), further(node.whenFalse)])
    }
    if (ts.isBinaryExpression(node)) return strongest([further(node.left), further(node.right)])
    if (ts.isFunctionLike(node)) return strongest(answersOf(node).map((answer) => further(answer)))
    if (ts.isIdentifier(node)) {
      if (isFilingHelper(node.text, module)) return 'helper'
      const placed = resolve(node, module)
      if (placed === 'parameter') return 'handed'
      return placed === undefined ? 'absent' : further(placed.node, placed.module)
    }
    if (ts.isCallExpression(node)) {
      const maps = ['map', 'flatMap'].includes(calleeName(node) ?? '')
      const [builder] = node.arguments
      return maps && builder !== undefined ? further(builder) : further(node.expression)
    }
    return 'absent'
  }

  // --- the columns of a hand-written statement -------------------------------------

  /** What a hole among the columns adds: a fragment of the helper, or the column by its name. */
  const filingOfHole = (raw: ts.Node, module: Module, column: string, depth = 0): Filing => {
    if (depth > 3) return 'absent'
    const found: Filing[] = []
    visitAll(raw, (node) => {
      if (ts.isTemplateLiteralToken(node) || ts.isStringLiteralLike(node)) {
        found.push(filingOfText(node.text, column))
      }
      if (!ts.isIdentifier(node)) return
      if (isFilingHelper(node.text, module)) found.push('helper')
      if (node.text === 'ORGANIZATION_COLUMN') found.push('named')
      const property = ts.isPropertyAccessExpression(node.parent) && node.parent.name === node
      const placed = property ? undefined : resolve(node, module)
      if (placed !== undefined && placed !== 'parameter' && placed.module === module) {
        found.push(filingOfHole(placed.node, module, column, depth + 1))
      }
    })
    return strongest(found)
  }

  /** From the name of the table to the first `)`: the columns the statement names. */
  const filingOfColumns = (
    template: ts.TemplateExpression,
    first: number,
    module: Module,
    column: string
  ): Filing => {
    const found: Filing[] = []
    for (const [index, span] of template.templateSpans.entries()) {
      if (index < first) continue
      if (index > first) found.push(filingOfHole(span.expression, module, column))
      const [columns = ''] = span.literal.text.split(')')
      found.push(filingOfText(columns, column))
      if (span.literal.text.includes(')')) break
    }
    return strongest(found)
  }

  const insertsOf = (source: DoorSource, columns: ReadonlyMap<string, string>): ModuleInserts => {
    const nothing = { path: source.path, sites: [], unread: 0 }
    if (!INSERT.test(source.text)) return nothing
    const module = moduleOf(source)
    const sites: InsertSite[] = []
    let unread = 0
    const add = (node: ts.Node, keys: readonly string[], filing: (column: string) => Filing) => {
      const line = module.sf.getLineAndCharacterOfPosition(node.getStart(module.sf)).line + 1
      if (keys.length === 0) unread += 1
      for (const table of new Set(keys)) {
        if (table === RUN_TIME_TABLE) unread += 1
        const column = columns.get(table)
        if (column !== undefined) sites.push({ table, line, filing: filing(column) })
      }
    }
    visitAll(module.sf, (node) => {
      if (ts.isCallExpression(node) && calleeName(node) === 'values') {
        const into = ts.isPropertyAccessExpression(node.expression) && node.expression.expression
        const [row] = node.arguments
        if (into === false || row === undefined) return
        if (!ts.isCallExpression(into) || calleeName(into) !== 'insert') return
        const [table] = into.arguments
        if (table === undefined) return
        add(node, tablesNamed(table, module), (column) => filingOfRow(row, module, camel(column)))
      }
      if (ts.isTemplateExpression(node)) {
        const heads = [node.head, ...node.templateSpans.map((span) => span.literal)]
        for (const [index, span] of node.templateSpans.entries()) {
          if (!INSERT_INTO.test(heads[index]?.text ?? '')) continue
          add(node, tablesNamed(span.expression, module), (column) =>
            filingOfColumns(node, index, module, column)
          )
        }
        for (const [index, head] of heads.entries()) {
          for (const match of head.text.matchAll(INSERT_FIXED)) {
            const open = match[3] !== ')'
            add(node, [keyOf(match[1] ?? '')], (column) =>
              strongest([
                filingOfText(match[2] ?? '', column),
                ...(open ? [filingOfColumns(node, index - 1, module, column)] : []),
              ])
            )
          }
        }
      }
      if (ts.isStringLiteralLike(node)) {
        for (const match of node.text.matchAll(INSERT_FIXED)) {
          add(node, [keyOf(match[1] ?? '')], (column) => filingOfText(match[2] ?? '', column))
        }
      }
    })
    return { path: source.path, sites, unread }
  }

  return { insertsOf }
}
