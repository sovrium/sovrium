/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a module of `src/` reaches of the records an app keeps for its customers,
 * read off its syntax, for part C of the `Organization Door Census`
 * (`scripts/drift/check-organization-door-census-doors.ts`).
 *
 * Two ways a module reaches them:
 *
 * - **An app table, named outside the statement builder.** `tableIdentifier(…)`
 *   anywhere but before a `.` (which qualifies a column), or anything a caller
 *   can choose standing where SQL names a relation: after `FROM`, `JOIN`,
 *   `INTO` or `UPDATE` in a template. A name held in a `const` of the module is
 *   followed to its initialiser.
 * - **An engine table that carries an organisation**, or one reached through
 *   such a table (the `own` and `through` verdicts of
 *   `scripts/baselines/organization-engine-tables.json`): its Drizzle object, an
 *   exported selector of one, a `systemTableRef`-like call naming it, its
 *   qualified name in SQL text or in `identifier(…)`, or an exported helper that
 *   writes one of these for its callers.
 *
 * SQL keywords are matched in capitals, as every statement of the tree writes
 * them. A fragment HANDED to a module (`FROM ${relation}` in a tagged template,
 * where `relation` is a parameter) names nothing there: the module that built it
 * did, and is the one listed. In an untagged template the same hole is text, so
 * it does name the table.
 */

import ts from 'typescript'
import { parseModule, unwrapExpression, visitAll } from '../ts-ast-reader'
import { specifierCandidates } from './row-level-door-imports'

/** One module, repo-relative, with its text. */
export interface DoorSource {
  readonly path: string
  readonly text: string
}

/** What the reading of one module needs to know of the engine's own tables. */
export interface EngineNames {
  /** The key (`system.x`) of the table each exported Drizzle object declares, by export name. */
  readonly objects: ReadonlyMap<string, string>
  /** The keys that carry an organisation, or are reached through a table that does. */
  readonly limited: ReadonlySet<string>
  /** Per module, the exports that hand out a table, object or name, and the keys they hand out. */
  readonly selectors: ReadonlyMap<string, ReadonlyMap<string, readonly string[]>>
}

/** What one module names. Both lists empty: it reaches nothing a customer keeps. */
export interface DoorReach {
  /** Each app table named outside the builder, as the source writes it. */
  readonly app: readonly string[]
  /** Each engine table named, by key; {@link RUN_TIME_TABLE} for a name chosen as it runs. */
  readonly engine: readonly string[]
}

/** An engine table whose name the module chooses as it runs. */
export const RUN_TIME_TABLE = '(chosen at run time)'

/** The one module that may name an app table for a caller. */
export const BUILDER_MODULE =
  'src/infrastructure/database/table-queries/statement/tenant-relation.ts'

/**
 * The modules defining how a table is NAMED: the builder, and the helpers whose
 * calls and selectors this reading recognises in every other module. They read
 * no row, so they are not doors; each must exist, or the census throws.
 */
export const NAMING_MODULES: readonly string[] = [
  BUILDER_MODULE,
  'src/infrastructure/database/drizzle/dialect-schema.ts',
  'src/infrastructure/database/sql/dialect-ddl.ts',
  'src/infrastructure/database/sql/dialect-sql.ts',
  'src/infrastructure/database/sql/dialect-sql-strategy.ts',
]

/** Where the engine's tables are declared: they define a table, and read none. */
const DECLARING =
  /^src\/infrastructure\/(?:database\/drizzle\/schema(?:-sqlite)?(?:\/|\.ts$)|auth\/better-auth\/schema(?:\/|\.ts$))/

export const declaresEngineTables = (path: string): boolean => DECLARING.test(path)

const RELATION_POSITION = /\b(?:FROM|JOIN|INTO|UPDATE)\s+(?:ONLY\s+)?"?$/
/** The `FROM` of a comparison or of a function's arguments, which names no relation. */
const OTHER_FROM = /(?:\bDISTINCT\s+|\b(?:EXTRACT|SUBSTRING|TRIM|OVERLAY)\([^()]*)FROM\s+$/
const ENGINE_NAME_IN_SQL =
  /\b(?:FROM|JOIN|INTO|UPDATE)\s+"?(system|auth|public)"?[._]"?([a-z_]\w*)/g

/** A call naming an engine table by its bare name. */
const ENGINE_REFERENCE: ReadonlyMap<string, 'system' | 'auth'> = new Map([
  ['systemTableRef', 'system'],
  ['systemTableRefOn', 'system'],
  ['sqliteSystemTableName', 'system'],
  ['qualifiedSystemTable', 'system'],
  ['authTableRef', 'auth'],
  ['authTableRefOn', 'auth'],
  ['qualifiedAuthTable', 'auth'],
  ['evidenceTable', 'system'],
])

/** What the builder hands out: a relation already limited to the caller. */
const BUILDER_CALLS = new Set(['tenantRelation', 'tenantRows', 'tenantTarget'])

/** What makes a text a statement, and not the name of a table. */
const SQL_STATEMENT = /\b(?:SELECT|INSERT|UPDATE|DELETE|FROM|JOIN)\b/

/** Cheap: a module with none of these hands out no table, and is not parsed for one. */
const HANDS_OUT =
  /resolveDialectSchema\(|TableRef(?:On)?\(|qualified(?:System|Auth)Table\(|sqliteSystemTableName\(|identifier\('(?:system|auth)/

/** Cheap: a module with none of these names no table at all, and is not parsed. */
const MAY_REACH =
  /identifier\('(?:system|auth)|tableIdentifier|TableRef|evidenceTable|qualified(?:System|Auth)Table|sqliteSystemTableName|\b(?:FROM|JOIN|INTO|UPDATE)\s|drizzle\/|\/schema['/]|resolveDialectSchema/

export const calleeName = (call: ts.CallExpression): string | undefined =>
  ts.isIdentifier(call.expression)
    ? call.expression.text
    : ts.isPropertyAccessExpression(call.expression)
      ? call.expression.name.text
      : undefined

/** The text of `identifier('…')`, when the source fixes it. */
const identifierText = (node: ts.Node | undefined): string | undefined => {
  if (node === undefined || !ts.isCallExpression(node)) return undefined
  const [name] = node.arguments
  return calleeName(node) === 'identifier' && name !== undefined && ts.isStringLiteralLike(name)
    ? name.text
    : undefined
}

/** `identifier('system')}.${identifier('x')` of one template: PostgreSQL's spelling. */
const engineTablesOfSpans = (template: ts.TemplateExpression): readonly string[] =>
  template.templateSpans.flatMap((span, index) => {
    const schema = identifierText(span.expression)
    const table = identifierText(template.templateSpans[index + 1]?.expression)
    const joined = span.literal.text === '.' && (schema === 'system' || schema === 'auth')
    return joined && table !== undefined ? [`${schema}.${table}`] : []
  })

/** A call naming an engine table: a reference to it, or `identifier('system_x')`, SQLite's spelling. */
export const engineTablesOfCall = (call: ts.CallExpression): readonly string[] => {
  const flat = /^(system|auth)_(\w+)$/.exec(identifierText(call) ?? '')
  if (flat !== null) return [`${flat[1]}.${flat[2]}`]
  const schema = ENGINE_REFERENCE.get(calleeName(call) ?? '')
  if (schema === undefined) return []
  const name = call.arguments.find(ts.isStringLiteralLike)
  return [name === undefined ? RUN_TIME_TABLE : `${schema}.${name.text}`]
}

/** Every engine table `node` names by a call. */
export const engineTablesNamedIn = (node: ts.Node): readonly string[] => {
  const keys: string[] = []
  visitAll(node, (child) => {
    if (ts.isCallExpression(child)) keys.push(...engineTablesOfCall(child))
    if (ts.isTemplateExpression(child)) keys.push(...engineTablesOfSpans(child))
  })
  return keys
}

const holds = (node: ts.Node, test: (node: ts.Node) => boolean): boolean => {
  let found = false
  visitAll(node, (child) => {
    if (test(child)) found = true
  })
  return found
}

export interface ImportedName {
  readonly exported: string
  readonly specifier: string
}

/** Every value a module imports by name, under its local spelling. */
export const importedNames = (sf: ts.SourceFile): ReadonlyMap<string, ImportedName> =>
  new Map(
    sf.statements.filter(ts.isImportDeclaration).flatMap((node) => {
      const clause = node.importClause
      const bindings = clause?.namedBindings
      if (clause === undefined || clause.isTypeOnly) return []
      if (bindings === undefined || !ts.isNamedImports(bindings)) return []
      if (!ts.isStringLiteralLike(node.moduleSpecifier)) return []
      const specifier = node.moduleSpecifier.text
      return bindings.elements
        .filter((element) => !element.isTypeOnly)
        .map(
          (element) =>
            [
              element.name.text,
              { exported: (element.propertyName ?? element.name).text, specifier },
            ] as const
        )
    })
  )

/** The engine tables each local name of a module stands for, by import. */
export const tableNamesOf = (
  source: DoorSource,
  sf: ts.SourceFile,
  names: Pick<EngineNames, 'objects' | 'selectors'>
): ReadonlyMap<string, readonly string[]> =>
  new Map(
    [...importedNames(sf)].flatMap(([local, { exported, specifier }]) => {
      const candidates = specifierCandidates(source.path, specifier) ?? []
      if (candidates.some(declaresEngineTables)) {
        const key = names.objects.get(exported)
        return key === undefined ? [] : [[local, [key]] as const]
      }
      const keys = candidates.map((path) => names.selectors.get(path)?.get(exported)).find(Boolean)
      return keys === undefined ? [] : [[local, keys] as const]
    })
  )

/**
 * The tables an exported helper names for its callers, when naming is all it
 * does: `(dialect) => dialect.sql.systemTableRef('x')`. One that holds a
 * statement reads the table itself, and hands out nothing.
 */
const tablesNamedFor = (initializer: ts.Expression): readonly string[] => {
  if (!ts.isArrowFunction(initializer) || ts.isBlock(initializer.body)) return []
  const { body } = initializer
  const reads = holds(body, (n) => ts.isTemplateLiteralToken(n) && SQL_STATEMENT.test(n.text))
  return reads ? [] : engineTablesNamedIn(body).filter((key) => key !== RUN_TIME_TABLE)
}

/**
 * The exports of a module that hand out a table for the active database:
 * `export const x = resolveDialectSchema(a, b)`, a function answering one, or a
 * helper writing its name.
 */
export const selectorsIn = (
  source: DoorSource,
  objects: ReadonlyMap<string, string>
): ReadonlyMap<string, readonly string[]> => {
  if (!HANDS_OUT.test(source.text)) return new Map()
  const naming = NAMING_MODULES.includes(source.path)
  const sf = parseModule(source.path, source.text)
  const tables = tableNamesOf(source, sf, { objects, selectors: new Map() })
  return new Map(
    sf.statements
      .filter(ts.isVariableStatement)
      .filter((node) => node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword))
      .flatMap((node) => [...node.declarationList.declarations])
      .flatMap((declaration) => {
        if (!ts.isIdentifier(declaration.name) || declaration.initializer === undefined) return []
        const keys = new Set<string>(naming ? [] : tablesNamedFor(declaration.initializer))
        visitAll(declaration.initializer, (node) => {
          if (!ts.isCallExpression(node) || calleeName(node) !== 'resolveDialectSchema') return
          for (const argument of node.arguments) {
            if (ts.isIdentifier(argument))
              for (const k of tables.get(argument.text) ?? []) keys.add(k)
          }
        })
        return keys.size === 0 ? [] : [[declaration.name.text, [...keys]] as const]
      })
  )
}

const shown = (node: ts.Node, sf: ts.SourceFile): string => {
  const text = node.getText(sf).replace(/\s+/g, ' ')
  return text.length > 60 ? `${text.slice(0, 57)}…` : text
}

/** Every `const` of the module that has an initialiser, by name; a name declared twice is dropped. */
const constantsOf = (sf: ts.SourceFile): ReadonlyMap<string, readonly ts.Expression[]> => {
  const found = new Map<string, ts.Expression[]>()
  visitAll(sf, (node) => {
    if (!ts.isVariableDeclaration(node) || node.initializer === undefined) return
    if (ts.isIdentifier(node.name)) {
      found.set(node.name.text, [...(found.get(node.name.text) ?? []), node.initializer])
    }
  })
  return found
}

type Named = 'app' | 'engine' | 'builder' | 'fixed' | 'handed'

/** What reading a module turns up of itself: its names, its constants. */
interface Reading {
  readonly sf: ts.SourceFile
  readonly tables: ReadonlyMap<string, readonly string[]>
  readonly constants: ReadonlyMap<string, readonly ts.Expression[]>
}

/** A name fixed in the source: a literal, or a constant holding one (an imported one by its capitals). */
const isFixedName = (expression: ts.Expression, reading: Reading): boolean => {
  const node = unwrapExpression(expression)
  if (ts.isStringLiteralLike(node)) return true
  if (!ts.isIdentifier(node)) return false
  const initialisers = reading.constants.get(node.text)
  return initialisers === undefined
    ? /^[A-Z][A-Z0-9_]+$/.test(node.text)
    : initialisers.every((initialiser) => ts.isStringLiteralLike(unwrapExpression(initialiser)))
}

/** A call that turns a name into a relation, over a name the source does not fix. */
const isNamingCall =
  (reading: Reading) =>
  (node: ts.Node): boolean => {
    if (!ts.isCallExpression(node)) return false
    const [name] = node.arguments
    return (
      /^(?:tableIdentifier|databaseTableName|identifier|quote\w*)$/.test(calleeName(node) ?? '') &&
      name !== undefined &&
      !isFixedName(name, reading)
    )
  }

/** What the expression standing for a relation names, followed through the module's constants. */
const namedBy = (expression: ts.Expression, reading: Reading, depth = 0): Named => {
  const node = unwrapExpression(expression)
  if (isFixedName(node, reading)) return 'fixed'
  if (ts.isIdentifier(node)) {
    if (reading.tables.has(node.text)) return 'engine'
    const initialisers = reading.constants.get(node.text) ?? []
    if (depth > 4 || initialisers.length === 0) return 'handed'
    const each = initialisers.map((initialiser) => namedBy(initialiser, reading, depth + 1))
    return each.find((named) => named === 'app') ?? each[0] ?? 'handed'
  }
  if (holds(node, (n) => ts.isCallExpression(n) && BUILDER_CALLS.has(calleeName(n) ?? ''))) {
    return 'builder'
  }
  if (holds(node, (n) => ts.isCallExpression(n) && ENGINE_REFERENCE.has(calleeName(n) ?? ''))) {
    return 'engine'
  }
  if (holds(node, isNamingCall(reading))) return 'app'
  if (holds(node, (n) => ts.isIdentifier(n) && reading.tables.has(n.text))) return 'engine'
  return 'handed'
}

const isTagged = (template: ts.TemplateExpression): boolean =>
  ts.isTaggedTemplateExpression(template.parent)

/** The app tables one template names where SQL expects a relation. */
const appTablesInTemplate = (
  template: ts.TemplateExpression,
  reading: Reading
): readonly string[] =>
  template.templateSpans.flatMap((span, index) => {
    const before = [template.head, ...template.templateSpans.slice(0, index).map((s) => s.literal)]
      .map((literal) => literal.text)
      .join('?')
    if (!RELATION_POSITION.test(before) || OTHER_FROM.test(before)) return []
    const named = namedBy(span.expression, reading)
    return named === 'app' || (named === 'handed' && !isTagged(template))
      ? [shown(span.expression, reading.sf)]
      : []
  })

/** Whether a node is written before a `.` in its template: it qualifies a column, and names nothing. */
const qualifiesColumn = (node: ts.Node): boolean =>
  ts.isTemplateSpan(node.parent) && node.parent.literal.text.startsWith('.')

const isTypePosition = (node: ts.Node): boolean =>
  ts.isTypeQueryNode(node.parent) ||
  ts.isQualifiedName(node.parent) ||
  ts.isImportSpecifier(node.parent)

const engineTablesOfText = (text: string): readonly string[] =>
  [...text.matchAll(ENGINE_NAME_IN_SQL)].map((match) => `${match[1]}.${match[2]}`)

const NOTHING: DoorReach = { app: [], engine: [] }

/** What `source` reaches of the records an app keeps for its customers. */
export const reachOf = (source: DoorSource, names: EngineNames): DoorReach => {
  if (NAMING_MODULES.includes(source.path) || declaresEngineTables(source.path)) return NOTHING
  if (!MAY_REACH.test(source.text)) return NOTHING
  const sf = parseModule(source.path, source.text)
  const reading: Reading = {
    sf,
    tables: tableNamesOf(source, sf, names),
    constants: constantsOf(sf),
  }
  const app = new Set<string>()
  const engine = new Set<string>()
  visitAll(sf, (node) => {
    if (ts.isTemplateExpression(node)) {
      for (const table of appTablesInTemplate(node, reading)) app.add(table)
      for (const key of engineTablesOfSpans(node)) engine.add(key)
    }
    if (ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
      for (const key of engineTablesOfText(node.text)) engine.add(key)
    }
    if (ts.isStringLiteralLike(node))
      for (const key of engineTablesOfText(node.text)) engine.add(key)
    if (ts.isCallExpression(node)) {
      if (calleeName(node) === 'tableIdentifier' && !qualifiesColumn(node)) app.add(shown(node, sf))
      for (const key of engineTablesOfCall(node)) engine.add(key)
    }
    if (ts.isIdentifier(node) && !isTypePosition(node)) {
      for (const key of reading.tables.get(node.text) ?? []) engine.add(key)
    }
  })
  return {
    app: [...app].toSorted(),
    engine: [...engine]
      .filter((key) => key === RUN_TIME_TABLE || names.limited.has(key))
      .toSorted(),
  }
}

// =============================================================================
// The builder, and what goes round it
// =============================================================================

/** The names that make a dialect limited to nobody: a use of one is declared, with its reason. */
const BEYOND: ReadonlyMap<string, string> = new Map([
  ['beyondOrganizations', BUILDER_MODULE],
  ['NEUTRAL_REACH', 'src/domain/models/app/auth/organization-reach-service.ts'],
])

/** How one module uses the statement builder. */
export interface BuilderUse {
  /** It takes a value of the builder by name. */
  readonly imports: boolean
  /** How many times it asks for a dialect limited to no organisation. */
  readonly beyond: number
  /** It re-exports the builder, takes it whole, or makes its dialect by a cast: unreadable. */
  readonly unreadable: boolean
}

const NO_USE: BuilderUse = { imports: false, beyond: 0, unreadable: false }

const isBuilder = (source: DoorSource, specifier: ts.Expression | undefined): boolean =>
  specifier !== undefined &&
  ts.isStringLiteralLike(specifier) &&
  (specifierCandidates(source.path, specifier.text)?.includes(BUILDER_MODULE) ?? false)

/** How `source` uses the builder, by resolved import and never by a name in the text. */
export const builderUseOf = (source: DoorSource): BuilderUse => {
  if (source.path === BUILDER_MODULE || source.path.startsWith('src/domain/')) return NO_USE
  if (!/tenant-relation|TenantDialect|NEUTRAL_REACH/.test(source.text)) return NO_USE
  const sf = parseModule(source.path, source.text)
  const names = importedNames(sf)
  const beyondNames = new Set(
    [...names].flatMap(([local, { exported, specifier }]) => {
      const home = BEYOND.get(exported)
      const comesFrom = specifierCandidates(source.path, specifier) ?? []
      return home !== undefined && comesFrom.includes(home) ? [local] : []
    })
  )
  let beyond = 0
  let unreadable = false
  visitAll(sf, (node) => {
    if (ts.isIdentifier(node) && beyondNames.has(node.text) && !isTypePosition(node)) beyond += 1
    if (ts.isExportDeclaration(node) && isBuilder(source, node.moduleSpecifier)) unreadable = true
    if (ts.isNamespaceImport(node) && isBuilder(source, node.parent.parent.moduleSpecifier)) {
      unreadable = true
    }
    if (ts.isAsExpression(node) && node.type.getText(sf) === 'TenantDialect') unreadable = true
  })
  return {
    imports: [...names.values()].some(({ specifier }) =>
      (specifierCandidates(source.path, specifier) ?? []).includes(BUILDER_MODULE)
    ),
    beyond,
    unreadable,
  }
}

// =============================================================================
// Who runs a module
// =============================================================================

const REFERENCE =
  /(?:^|\n)\s*(?:import|export)\b(\s+type\b)?([^'"`;]*?)from\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g

/**
 * The modules that run each module: a value import, a re-export or an
 * `import()`. An `import type` runs nothing, so it is not one.
 */
export const importersOf = (
  sources: readonly DoorSource[]
): ReadonlyMap<string, ReadonlySet<string>> => {
  const known = new Set(sources.map((source) => source.path))
  const importers = new Map<string, Set<string>>()
  for (const source of sources) {
    for (const [, typeOnly, clause, specifier, dynamic] of source.text.matchAll(REFERENCE)) {
      // `import type, { x }` is not TypeScript; `import type from './x'` names a default `type`.
      if (typeOnly !== undefined && (clause ?? '').trim() !== '') continue
      const target = (specifierCandidates(source.path, specifier ?? dynamic ?? '') ?? []).find(
        (path) => known.has(path)
      )
      if (target === undefined || target === source.path) continue
      importers.set(target, (importers.get(target) ?? new Set()).add(source.path))
    }
  }
  return importers
}

/**
 * `whole` and its parts: every module that only they run, however deep. A part
 * of a module that answers nobody answers nobody either; the day another module
 * imports it, it stops being a part.
 */
export const withParts = (
  whole: ReadonlySet<string>,
  importers: ReadonlyMap<string, ReadonlySet<string>>
): ReadonlySet<string> => {
  const inside = new Set(whole)
  const grow = (): boolean => {
    const next = [...importers].filter(
      ([path, by]) => !inside.has(path) && [...by].every((importer) => inside.has(importer))
    )
    for (const [path] of next) inside.add(path)
    return next.length > 0
  }
  while (grow());
  return inside
}
