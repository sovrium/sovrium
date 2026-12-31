/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Permission Evaluator Drift Checker (standalone)
 *
 * Detects **inert permission config** — a permission key that `AppSchema`
 * accepts but that no runtime ever reads — the specs that configure such a key
 * and therefore prove nothing, and **hand-rolled `.includes()` permission
 * ladders** outside the canonical evaluator.
 *
 * Why this is a false-green detector, not a style nit
 * ---------------------------------------------------
 * `AppSchema` accepts a permission key as soon as it is declared. Accepting is
 * NOT enforcing. When a key is declared but nothing reads it, the config is
 * inert, and a spec that sets it and then asserts a denial is **definitionally
 * vacuous**: it passes, but not because the permission was enforced. Whatever
 * produced the expected status came from some other code path, so the spec
 * guards nothing while reading as coverage. That is a green test next to a
 * broken guarantee.
 *
 * DEC-072 states the rule this check holds: a declared permission is consulted.
 *
 * WHY IT IS AN AST PASS, NOT A REGEX PASS
 * ---------------------------------------
 * A regex over the text of `src/` cannot see the two boundaries the interesting
 * questions are asked across:
 *
 *   - the FILE boundary — "is this read in the gate file it is supposed to be
 *     in?"; and
 *   - the FUNCTION boundary — "which function does this read live in?". Without
 *     it the check could report THAT a key is read but never HOW, and a
 *     `.includes()` ladder reading a permission would be indistinguishable from
 *     a correct evaluation.
 *
 * Every file is parsed once with the TypeScript compiler API
 * (`ts.createSourceFile`, syntactic only — no `ts.Program`, no type checker),
 * and every question is asked of real syntax nodes. Comment- and
 * string-stripping is not a concern: a key named in a doc-comment is not
 * a node, so it cannot be mistaken for a read.
 *
 * WHY IT COVERS SIX SURFACES, NOT ONE
 * -----------------------------------
 * Permissions are declared on tables, buckets, forms, pages, agents and views.
 * Asking only whether every TABLE-level key has a same-named
 * `has<Key>Permission` export would say nothing about the other five.
 *
 * WHAT IT ASSERTS
 * ---------------
 * 1. `PERMISSION_OPS` still mirrors the table permissions struct.
 * 2. **Every declared key on every surface is READ somewhere in `src/`.**
 *    Accepted evidence, all node-based:
 *      a. a literal accessor read — a property access named `<key>` whose base
 *         identifier carries an accessor-root SEGMENT (`view.permissions.read`,
 *         `publicPermissions.public`, `form.access?.require`);
 *      b. a `has<Key>Permission` evaluator export (the TABLE surface's idiom);
 *      c. a computed accessor read (`permissions?.[action]`) inside the
 *         surface's named gate FILE, combined with the key appearing in that
 *         surface's dispatch map.
 * 3. **No `.includes()` permission ladder outside the allowlist.** A call
 *    `X.includes(…)` is drift when `X` statically resolves to a permission
 *    value — a property access named after a declared key, or a local bound to
 *    one. The declared value is a three-rung ladder, and `.includes` on the
 *    `'all'` / `'authenticated'` rungs is `String.prototype.includes`: a
 *    SUBSTRING match, which is not an authorization decision. The report
 *    names the enclosing FUNCTION, which is only possible because the evidence
 *    comes from nodes.
 * 4. No spec configures a key without an evaluator (vacuous coverage).
 * 5. Every prefix registered with the session reader and no gate carries a
 *    reviewed reason (`lib/self-gated-prefix-scan.ts`).
 *
 * `sovrium/no-inline-permission-ladder` self-documents that it cannot see
 * `.includes` ladders (name-based selectors cannot tell a permission array from
 * any other array). Assertion 3 is this check's half of that split; the ESLint
 * rule keeps the `===`-shaped half. Neither is redundant.
 *
 * WHAT IT CANNOT SEE
 * ------------------
 * - **Attribution, by default.** Read evidence is matched across the whole of
 *   `src/` unless a surface sets `readsIn`, so a key NAME shared by two
 *   surfaces is covered as soon as EITHER is enforced. `require` is the live
 *   instance: the form and page surfaces both declare it, and a read on the
 *   page path alone keeps the form path green. A blanket attribution map would
 *   need a hand-written entry per surface — a list that goes stale silently,
 *   which is the failure mode this check exists to end — so it stays opt-in.
 *   The VIEW surface opts in, because it has to: its keys are named `read` and
 *   `write`, which are also the FIELD permission keys, and those are genuinely
 *   read elsewhere.
 * - **Correctness of a read.** It proves a key is READ, never that the reading
 *   is right. Assertion 3 removes ONE wrong-reading shape, not the class.
 * - **Laundered receivers.** `X.includes()` is resolved syntactically: a
 *   property access, or a local bound directly to one. A permission that has
 *   passed through a function first is invisible — `page-access-check.ts`
 *   destructures `splitGroupReferences(require)` and tests `roles.includes(…)`,
 *   and this check does not see it. Resolving that needs the type checker.
 * - **Other ladder shapes.** `.indexOf(r) !== -1`, `.some(r => r === role)`,
 *   `switch`, and lookup tables are all unseen.
 *
 * Usage:
 *   bun run scripts/drift/check-permission-evaluator-drift.ts [--quiet]
 *
 * Exit codes:
 *   0  every declared permission key is read, no hand-rolled ladder, no vacuous spec
 *   1  drift detected (details printed to stderr)
 *   2  unexpected error — including any named-symbol lookup that MISSED. Every
 *      such lookup throws rather than returning `''`/`[]`, because a check that
 *      silently finds nothing to compare reports success while guarding nothing.
 */

import { readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { walkSync } from '../lib/drift/walk'
import {
  FIELD_BLOCK_READERS,
  findFieldBlockReads,
  reportFieldBlockReads,
  type FieldBlockRead,
} from '../lib/permission-blind-spot-scans'
import { posixRelative } from '../lib/posix-path'
import { reviewSelfGatedPrefixes } from '../lib/self-gated-prefixes'
import {
  containsMethodCall,
  enclosingFunctionName,
  fail,
  findConstInitializer,
  identifiersIn,
  lineOf,
  parseModule,
  readConstStringArray,
  readObjectLiteralKeys,
  readStructMembers,
  resolveImportSpecifier,
  snippetOf,
  unwrapExpression,
  unwrapSchemaDeclaration,
} from '../lib/ts-ast-reader'
import type { DriftOutcome } from '../lib/drift-types'

// =============================================================================
// Constants
// =============================================================================

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url))

const PERMISSION_OPS_SOURCE = 'src/domain/models/app/tables/table-permission-groups-validation.ts'
const EVALUATORS_SOURCE = 'src/domain/models/app/auth/permission-evaluator-service.ts'
const PERMISSIONS_SCHEMA_SOURCE = 'src/domain/models/app/tables/permissions.ts'
const SPECS_DIR = 'specs'

/**
 * The ROOT of the permission-value alias chain, as a (file, export) pair.
 *
 * Named as a pair rather than by bare identifier because the surfaces reach it
 * through re-exports: `views/permissions.ts` declares its members with
 * `TablePermissionSchema`, which `tables/permissions.ts` declares as
 * `= PermissionValueSchema`, which it in turn imports from here. Resolving a
 * bare NAME could not follow that; resolving a (module, name) pair can, which
 * is what unblocked the view surface.
 */
const PERMISSION_VALUE_ROOT = {
  module: 'src/domain/models/app/auth/permissions.ts',
  name: 'PermissionValueSchema',
} as const

/**
 * The ONLY files allowed to read a raw permission value with `.includes()`.
 *
 * Deliberately two entries. Every file here is a place the ladder may be
 * spelled out by hand, so each is a hole the check cannot look into — the list
 * is kept at the modules whose STATED job is to be that hole.
 *
 *  - `permission-evaluation.ts` is THE evaluator every gate is supposed to
 *    funnel into. It currently produces no `.includes()` hit at all (its role
 *    matching goes through `groups.includes`, which is not a permission value),
 *    but it is listed because it is the one module that is by definition
 *    allowed to implement the ladder rather than call it.
 *  - `permission-evaluators.ts` holds the table `has<Key>Permission` family,
 *    whose five `<x>Permission.includes(userRole)` calls are the measured,
 *    legitimate consumers — each already guarded by an `Array.isArray` test, so
 *    none can degrade into the string-substring match this assertion hunts.
 *
 * Anything else reading a permission value must put it to `evaluatePermission`.
 */
const RAW_PERMISSION_VALUE_CONSUMERS: ReadonlySet<string> = new Set([
  'src/domain/models/app/auth/permission-evaluation.ts',
  'src/domain/models/app/auth/permission-evaluator-service.ts',
])

// =============================================================================
// Module graph — resolving the PermissionValue alias chain through imports
// =============================================================================

/** A parsed module, keyed by absolute path. */
export interface ModuleGraph {
  /** Names bound in `filePath` that denote a `PermissionValueSchema` alias. */
  readonly aliasNamesIn: (filePath: string) => ReadonlySet<string>
  readonly sourceFile: (filePath: string) => ts.SourceFile
}

/**
 * Build the alias resolver over an already-parsed module set.
 *
 * A name is an alias when it reaches {@link PERMISSION_VALUE_ROOT} through any
 * chain of `const X = Y` bindings, named imports (including `as` renames) and
 * `export … from` re-exports. Cycles terminate through the in-progress set.
 */
export function createModuleGraph(parsed: ReadonlyMap<string, ts.SourceFile>): ModuleGraph {
  const has = (path: string): boolean => parsed.has(path)
  const rootModule = join(REPO_ROOT, PERMISSION_VALUE_ROOT.module)
  if (!parsed.has(rootModule)) {
    fail(`the permission-value root module ${PERMISSION_VALUE_ROOT.module} was not parsed`)
  }

  const exportIsAlias = new Map<string, boolean>()
  const inProgress = new Set<string>()

  /** Whether `<module>` exports `<name>` as a PermissionValue alias. */
  const isAliasExport = (modulePath: string, name: string): boolean => {
    const cacheKey = `${modulePath}#${name}`
    const cached = exportIsAlias.get(cacheKey)
    if (cached !== undefined) return cached
    if (inProgress.has(cacheKey)) return false
    inProgress.add(cacheKey)
    const result = computeIsAliasExport(modulePath, name)
    inProgress.delete(cacheKey)
    exportIsAlias.set(cacheKey, result)
    return result
  }

  const computeIsAliasExport = (modulePath: string, name: string): boolean => {
    if (modulePath === rootModule && name === PERMISSION_VALUE_ROOT.name) return true
    const sf = parsed.get(modulePath)
    if (!sf) return false
    // `const <name> = <identifier>` where the identifier is itself an alias.
    const initializer = findConstInitializer(sf, name)
    if (initializer) {
      const value = unwrapSchemaDeclaration(initializer)
      if (ts.isIdentifier(value) && aliasNamesIn(modulePath).has(value.text)) return true
      return false
    }
    // `export { X as name } from './other'`
    for (const statement of sf.statements) {
      if (!ts.isExportDeclaration(statement) || !statement.exportClause) continue
      if (!ts.isNamedExports(statement.exportClause)) continue
      for (const element of statement.exportClause.elements) {
        if (element.name.text !== name) continue
        const original = element.propertyName?.text ?? name
        if (statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier)) {
          const target = resolveImportSpecifier(modulePath, statement.moduleSpecifier.text, has)
          if (target && isAliasExport(target, original)) return true
        } else if (isAliasExport(modulePath, original)) {
          return true
        }
      }
    }
    return false
  }

  const aliasCache = new Map<string, ReadonlySet<string>>()

  const aliasNamesIn = (filePath: string): ReadonlySet<string> => {
    const cached = aliasCache.get(filePath)
    if (cached) return cached
    const names = new Set<string>()
    // Seed before recursing so a self-referential module terminates.
    aliasCache.set(filePath, names)
    const sf = parsed.get(filePath)
    if (!sf) return names

    if (filePath === rootModule) names.add(PERMISSION_VALUE_ROOT.name)

    for (const statement of sf.statements) {
      if (!ts.isImportDeclaration(statement)) continue
      if (!ts.isStringLiteral(statement.moduleSpecifier)) continue
      const bindings = statement.importClause?.namedBindings
      if (!bindings || !ts.isNamedImports(bindings)) continue
      const target = resolveImportSpecifier(filePath, statement.moduleSpecifier.text, has)
      if (!target) continue
      for (const element of bindings.elements) {
        const original = element.propertyName?.text ?? element.name.text
        if (isAliasExport(target, original)) names.add(element.name.text)
      }
    }

    // Local `const X = <alias>` chains, iterated to a fixed point so ordering
    // inside the file does not matter.
    for (;;) {
      const before = names.size
      for (const statement of sf.statements) {
        if (!ts.isVariableStatement(statement)) continue
        for (const declaration of statement.declarationList.declarations) {
          if (!ts.isIdentifier(declaration.name) || !declaration.initializer) continue
          const value = unwrapSchemaDeclaration(declaration.initializer)
          if (ts.isIdentifier(value) && names.has(value.text)) names.add(declaration.name.text)
        }
      }
      if (names.size === before) break
    }
    return names
  }

  return {
    aliasNamesIn,
    sourceFile: (filePath) =>
      parsed.get(filePath) ?? fail(`module ${relative(REPO_ROOT, filePath)} was not parsed`),
  }
}

// =============================================================================
// Permission surfaces
// =============================================================================

/** How a struct's members become DECLARED keys. */
export type MemberKind =
  /** Members typed `PermissionValueSchema` (or an alias) — the three-rung ladder. */
  | 'permission-value'
  /**
   * Every member, whatever its schema type. Used for a struct that grants
   * access through a FLAG rather than a ladder — `{ public: true }` on a view.
   * The grant is real, so an unread member is just as inert; only its shape
   * differs, and the alias test cannot recognise `Schema.Literal(true)`.
   */
  | 'literal-flag'

/** One anchor of a surface: an exported struct plus how to read its members. */
export interface SurfaceAnchor {
  readonly name: string
  readonly memberKind: MemberKind
}

/**
 * A permission surface: the Effect Schema struct(s) declaring its grants, plus
 * how the runtime is expected to read them.
 */
export interface PermissionSurface {
  /** Human name used in the report. */
  readonly name: string
  /** File holding the schema struct(s). */
  readonly schemaSource: string
  /** The exported struct(s) to scan. A union surface declares more than one. */
  readonly anchors: readonly SurfaceAnchor[]
  /**
   * Accessor roots a read goes through: `bucket.permissions?.sign` has root
   * `permissions`; `form.access?.require` has root `access`. Matched against the
   * SEGMENTS of the base identifier, so `publicPermissions.public` counts —
   * see {@link identifierSegments}.
   */
  readonly accessorRoots: readonly string[]
  /**
   * Files a read must live in for this surface. Omitted = the whole of `src/`.
   *
   * Corpus-wide evidence is the default because a hand-written map of where
   * every surface's enforcement lives goes stale silently. But it is worthless
   * for a surface whose key NAMES fully collide with keys read elsewhere, and
   * the view surface is exactly that: `read` and `write` are also the FIELD
   * permission keys, which are genuinely read, so
   * a field-level `write` read would excuse a view-level one. Scoping the view surface to its one gate is
   * the only way it asserts anything at all.
   *
   * The staleness risk runs the safe way round: if the named file stops reading,
   * the surface's keys report as inert, which is loud.
   */
  readonly readsIn?: readonly string[]
  /**
   * Whether this surface's `has<Key>Permission` evaluators count as evidence.
   * TRUE only for the table surface: `hasDeletePermission` is a TABLE evaluator,
   * and letting it excuse a BUCKET key named `delete` is a cross-surface leak
   * that would report an inert bucket permission as enforced.
   */
  readonly evaluatorFunctionsCount?: boolean
  /**
   * Keys enforced through a COMPUTED accessor read (`permissions?.[action]`)
   * rather than a literal one, and the const whose members prove the action set
   * is total.
   *
   * Deliberately an explicit, short, reviewed list rather than "every key in the
   * guard": `canAct` never dispatches over `sign` and `signUpload`
   * (`BucketFileAction` excludes the signing kind), so those two answer for
   * their own literal reads.
   */
  readonly computedGate?: {
    /** `const <guard> = { … }` in the schema file. */
    readonly guard: string
    /** The keys the computed read is expected to cover. */
    readonly keys: readonly string[]
    /**
     * The file the computed read must live in. Scoped to ONE file on purpose:
     * four unrelated computed permission reads exist in `src/`, so a
     * corpus-wide test stays true after the gate this excuse describes is
     * deleted. Measured — an unscoped draft stayed green with `canAct`'s read
     * removed.
     */
    readonly in: string
  }
}

/**
 * The six permission surfaces `AppSchema` exposes.
 *
 * Adding a seventh surface to the schema without adding it here leaves it
 * unchecked — the same blind spot that let this checker stay green while five
 * incompatible undeclared-permission defaults drifted apart on the surfaces it
 * could not see.
 */
export const PERMISSION_SURFACES: readonly PermissionSurface[] = [
  {
    name: 'table',
    schemaSource: 'src/domain/models/app/tables/permissions.ts',
    anchors: [{ name: 'TablePermissionsSchema', memberKind: 'permission-value' }],
    accessorRoots: ['permissions'],
    evaluatorFunctionsCount: true,
  },
  {
    name: 'bucket',
    schemaSource: 'src/domain/models/app/buckets/permissions.ts',
    anchors: [{ name: 'BucketPermissionsSchema', memberKind: 'permission-value' }],
    accessorRoots: ['permissions'],
    // `canAct` gates the FILE endpoints with `bucket.permissions?.[action]`
    // typed `BucketFileAction` — the non-signing subset. The signing keys are
    // deliberately absent: `canSign` reads them LITERALLY and must keep doing so.
    computedGate: {
      guard: 'BUCKET_ACTION_KIND',
      keys: ['upload', 'download', 'delete'],
      in: 'src/presentation/api/buckets/routes.ts',
    },
  },
  {
    name: 'form access',
    schemaSource: 'src/domain/models/app/forms/access.ts',
    anchors: [{ name: 'FormAccessSchema', memberKind: 'permission-value' }],
    accessorRoots: ['access'],
  },
  {
    name: 'page access',
    schemaSource: 'src/domain/models/app/pages/access.ts',
    anchors: [{ name: 'PageAccessExtendedSchema', memberKind: 'permission-value' }],
    accessorRoots: ['access'],
  },
  {
    name: 'agent trigger',
    schemaSource: 'src/domain/models/app/agents/permissions.ts',
    anchors: [{ name: 'AgentPermissionsSchema', memberKind: 'permission-value' }],
    accessorRoots: ['permissions'],
  },
  {
    // `ViewPermissionsSchema` is a UNION of two structs, and both grant: one
    // through the ordinary ladder (`read`), one through a flag (`public`).
    // Both arms are scanned, because an unread member of either is inert config
    // an operator can nonetheless write. This surface is why the alias resolver
    // has to follow IMPORTS: its members are declared with
    // `TablePermissionSchema`, which is declared in another file entirely — and
    // why `readsIn` exists: its key names collide with the field surface's.
    name: 'view',
    schemaSource: 'src/domain/models/app/tables/views/permissions.ts',
    anchors: [
      { name: 'RoleBasedViewPermissionsSchema', memberKind: 'permission-value' },
      { name: 'PublicViewPermissionsSchema', memberKind: 'literal-flag' },
    ],
    accessorRoots: ['permissions'],
    // `viewGrantAdmits` is the rule every API route serving a view's rows asks.
    readsIn: ['src/domain/models/app/tables/view-read-grant-service.ts'],
  },
]

// =============================================================================
// Evidence gathering (per file, from nodes)
// =============================================================================

/**
 * Split an identifier into lower-cased word segments.
 *
 * `publicPermissions` -> `['public', 'permissions']`. Segment matching, not
 * substring matching: `effectivePerms` yields `['effective', 'perms']` and does
 * NOT match the root `permissions`. Measured against `src/`, moving from an
 * exact base-name test to a segment test unlocked exactly ONE key — the view
 * surface's `public`, read as `publicPermissions.public` — and added no key
 * that was not already covered, so the widening buys the view surface without
 * loosening any other.
 */
export function identifierSegments(name: string): readonly string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
}

/** The name a base expression contributes, for accessor-root matching. */
function baseIdentifierName(node: ts.Expression): string | undefined {
  const expression = unwrapExpression(node)
  if (ts.isIdentifier(expression)) return expression.text
  if (ts.isPropertyAccessExpression(expression)) return expression.name.text
  return undefined
}

/** A `X.includes(…)` call whose receiver resolves to a permission value. */
export interface LadderSite {
  readonly file: string
  readonly line: number
  /** The enclosing function, which is the whole point of the AST rewrite. */
  readonly fn: string
  /** The permission key the receiver reads. */
  readonly key: string
  readonly snippet: string
}

/** Evidence harvested from ONE parsed module. */
export interface FileEvidence {
  /** Permission key -> the accessor roots it was read off. */
  readonly accessorReads: ReadonlyMap<string, ReadonlySet<string>>
  /** Accessor roots that appear in a computed read (`permissions?.[expr]`). */
  readonly computedReadRoots: ReadonlySet<string>
  /** Hand-rolled `.includes()` ladders found in this file. */
  readonly ladderSites: readonly LadderSite[]
}

/**
 * Harvest read evidence and ladder sites from one module.
 *
 * `keys` is the union of every declared key across every surface; `roots` the
 * union of every accessor root. Attribution back to a surface happens in
 * {@link resolveSurfaceCoverage}.
 */
export function collectFileEvidence(
  sf: ts.SourceFile,
  relativePath: string,
  keys: ReadonlySet<string>,
  roots: ReadonlySet<string>
): FileEvidence {
  const accessorReads = new Map<string, Set<string>>()
  const computedReadRoots = new Set<string>()
  const ladderSites: LadderSite[] = []

  /** Locals bound directly to a permission read: `const p = perms?.create`. */
  const permissionLocals = new Map<string, string>()

  const bindLocals = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const value = unwrapExpression(node.initializer)
      if (ts.isPropertyAccessExpression(value) && keys.has(value.name.text)) {
        permissionLocals.set(node.name.text, value.name.text)
      }
    }
    ts.forEachChild(node, bindLocals)
  }
  bindLocals(sf)

  const recordRead = (key: string, root: string): void => {
    const set = accessorReads.get(key) ?? new Set<string>()
    set.add(root)
    accessorReads.set(key, set)
  }

  const visit = (node: ts.Node): void => {
    // (a) literal accessor read — `<base>.<key>` with an accessor-rooted base.
    if (ts.isPropertyAccessExpression(node) && keys.has(node.name.text)) {
      const baseName = baseIdentifierName(node.expression)
      if (baseName !== undefined) {
        for (const segment of identifierSegments(baseName)) {
          if (roots.has(segment)) recordRead(node.name.text, segment)
        }
      }
    }

    // (c) computed accessor read — `<base>[expr]` with an accessor-rooted base.
    if (ts.isElementAccessExpression(node)) {
      const baseName = baseIdentifierName(node.expression)
      if (baseName !== undefined) {
        for (const segment of identifierSegments(baseName)) {
          if (roots.has(segment)) computedReadRoots.add(segment)
        }
      }
    }

    // Assertion 3 — `X.includes(…)` over a permission value.
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'includes'
    ) {
      const receiver = unwrapExpression(node.expression.expression)
      const key = ts.isPropertyAccessExpression(receiver)
        ? keys.has(receiver.name.text)
          ? receiver.name.text
          : undefined
        : ts.isIdentifier(receiver)
          ? permissionLocals.get(receiver.text)
          : undefined
      if (key !== undefined) {
        ladderSites.push({
          file: relativePath,
          line: lineOf(sf, node),
          fn: enclosingFunctionName(node),
          key,
          snippet: snippetOf(sf, node),
        })
      }
    }

    ts.forEachChild(node, visit)
  }
  visit(sf)

  return { accessorReads, computedReadRoots, ladderSites }
}

/**
 * Extract permission keys that have an evaluator.
 *
 * `hasPermanentDeletePermission` -> `permanentDelete`. The `*ForRoles` variants
 * are deliberately matched too, since either form proves the key is read.
 */
export function extractEvaluatedPermissionKeys(sf: ts.SourceFile): readonly string[] {
  const keys = new Set<string>()
  const pattern = /^has([A-Z][A-Za-z0-9]*?)Permission(ForRoles)?$/
  for (const statement of sf.statements) {
    if (!ts.isFunctionDeclaration(statement) || !statement.name) continue
    const isExported = statement.modifiers?.some(
      (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword
    )
    if (isExported !== true) continue
    const match = pattern.exec(statement.name.text)
    const raw = match?.[1]
    if (raw === undefined) continue
    keys.add(raw.charAt(0).toLowerCase() + raw.slice(1))
  }
  if (keys.size === 0) {
    fail(`no has<Key>Permission exports found in ${relative(REPO_ROOT, sf.fileName)}`)
  }
  return [...keys]
}

// =============================================================================
// Vacuous spec sites
// =============================================================================

/** A spec site that configures a permission key no evaluator reads. */
export interface VacuousPermissionSite {
  readonly file: string
  readonly line: number
  readonly key: string
  readonly snippet: string
}

/** Whether a node sits inside a `test.fixme(…)` / `test.skip(…)` call. */
function insideDisabledTest(node: ts.Node): boolean {
  let current: ts.Node | undefined = node
  while (current) {
    if (ts.isCallExpression(current) && ts.isPropertyAccessExpression(current.expression)) {
      const { expression, name } = current.expression
      if (
        ts.isIdentifier(expression) &&
        expression.text === 'test' &&
        (name.text === 'fixme' || name.text === 'skip')
      ) {
        return true
      }
    }
    current = current.parent
  }
  return false
}

/**
 * Find `permissions: { … <key> … }` / `access: { … }` sites setting an
 * unevaluated key.
 *
 * Scoped to a permission object on purpose: `restore` and `delete` are ordinary
 * English words that appear all over spec prose, so an unscoped search would be
 * pure noise. With the AST that scoping is exact, where tracking brace depth
 * over text could be desynchronised by a brace inside a template expression.
 *
 * A `test.fixme()` / `test.skip()` spec CANNOT be a false-green, because it is
 * not green — it is an explicit, reviewed declaration that the behaviour is
 * unimplemented, which is exactly the honest state this check exists to produce.
 */
export function findVacuousPermissionSites(
  relativePath: string,
  sf: ts.SourceFile,
  unevaluatedKeys: readonly string[]
): readonly VacuousPermissionSite[] {
  if (unevaluatedKeys.length === 0) return []
  const wanted = new Set(unevaluatedKeys)
  const sites: VacuousPermissionSite[] = []

  /** Report every matching key anywhere inside a permission object. */
  const reportWithin = (node: ts.Node): void => {
    if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name) && wanted.has(node.name.text)) {
      sites.push({
        file: relativePath,
        line: lineOf(sf, node),
        key: node.name.text,
        snippet: snippetOf(sf, node),
      })
    }
    ts.forEachChild(node, reportWithin)
  }

  const visit = (node: ts.Node): void => {
    if (
      ts.isPropertyAssignment(node) &&
      ts.isIdentifier(node.name) &&
      (node.name.text === 'permissions' || node.name.text === 'access') &&
      ts.isObjectLiteralExpression(node.initializer) &&
      !insideDisabledTest(node)
    ) {
      reportWithin(node.initializer)
      return
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)

  return sites
}

// =============================================================================
// Surface coverage
// =============================================================================

/** A declared permission key that nothing in `src/` reads. */
export interface InertPermissionKey {
  readonly surface: string
  readonly key: string
}

/** A surface with its parsed declarations and gate inputs. */
export interface SurfaceInput {
  readonly surface: PermissionSurface
  readonly declared: readonly string[]
  readonly guardKeys: readonly string[]
  /** Whether `computedGate.in` still performs a computed read on a surface root. */
  readonly gateFilePerformsComputedRead: boolean
  /**
   * Accessor-read evidence VISIBLE TO THIS SURFACE: `key -> roots`.
   *
   * Corpus-wide for most surfaces, narrowed to `surface.readsIn` when the
   * surface declares one. Held per surface rather than shared, so a surface
   * whose key names collide with another's cannot borrow its evidence.
   */
  readonly accessorReads: ReadonlyMap<string, ReadonlySet<string>>
}

/**
 * Resolve, for every surface, which declared keys have evidence of being read.
 *
 * `evaluatorKeys` folds in the table surface's `has<Key>Permission` idiom, which
 * is a read by another name.
 */
export function resolveSurfaceCoverage(
  surfaces: readonly SurfaceInput[],
  evaluatorKeys: ReadonlySet<string>
): readonly InertPermissionKey[] {
  return surfaces.flatMap(
    ({
      surface,
      declared,
      guardKeys,
      gateFilePerformsComputedRead,
      accessorReads,
    }): InertPermissionKey[] => {
      const roots = new Set(surface.accessorRoots)
      const gate = surface.computedGate
      // The excuse holds only when BOTH halves are still true: the named file
      // still performs a computed read, AND the guard still classifies every key
      // the excuse covers. Either half disappearing re-reports the keys.
      const computedHolds =
        gate !== undefined &&
        gateFilePerformsComputedRead &&
        gate.keys.every((key) => guardKeys.includes(key))

      return declared
        .filter((key) => {
          const readRoots = accessorReads.get(key)
          if (readRoots && [...readRoots].some((root) => roots.has(root))) return false
          if (surface.evaluatorFunctionsCount === true && evaluatorKeys.has(key)) return false
          return !(computedHolds && gate.keys.includes(key))
        })
        .map((key) => ({ surface: surface.name, key }))
    }
  )
}

// =============================================================================
// Filesystem walk
// =============================================================================

/**
 * Every `.ts` / `.tsx` file under `dir`.
 *
 * Co-located unit tests are EXCLUDED. `expect(result.permissions?.upload)` in
 * a schema decode test proves the schema accepts the key — which is precisely
 * the inert-config state this check hunts, not evidence against it. Measured:
 * including them kept two dead bucket permissions green.
 */
const collectSourceFiles = (dir: string): readonly string[] =>
  walkSync({ root: dir, extensions: ['.ts', '.tsx'], excludeTests: true })

const collectSpecFiles = (dir: string): readonly string[] =>
  walkSync({ root: dir, extensions: ['.spec.ts'] })

// =============================================================================
// Orchestrator entry point
// =============================================================================

export async function runPermissionEvaluatorDrift(): Promise<DriftOutcome> {
  // ---------------------------------------------------------------------------
  // Parse every source module ONCE.
  // ---------------------------------------------------------------------------
  const srcFiles = collectSourceFiles(join(REPO_ROOT, 'src'))
  const parsed = new Map<string, ts.SourceFile>(
    await Promise.all(
      srcFiles.map(async (file): Promise<[string, ts.SourceFile]> => [
        file,
        parseModule(file, await readFile(file, 'utf-8')),
      ])
    )
  )
  const graph = createModuleGraph(parsed)

  const opsSource = graph.sourceFile(join(REPO_ROOT, PERMISSION_OPS_SOURCE))
  const evaluatorSource = graph.sourceFile(join(REPO_ROOT, EVALUATORS_SOURCE))
  const permissionsSchema = graph.sourceFile(join(REPO_ROOT, PERMISSIONS_SCHEMA_SOURCE))

  const declared = readConstStringArray(opsSource, 'PERMISSION_OPS')
  const evaluated = new Set(extractEvaluatedPermissionKeys(evaluatorSource))

  // ---------------------------------------------------------------------------
  // Keep the hand-written PERMISSION_OPS mirror honest against the schema it
  // mirrors. A key present in the schema but missing here would be invisible
  // to this check, so the gap is reported rather than silently tolerated.
  // ---------------------------------------------------------------------------
  const schemaKeys = declaredKeysOf(permissionsSchema, graph, {
    name: 'TablePermissionsSchema',
    memberKind: 'permission-value',
  })
  const declaredSet = new Set(declared)
  const missingFromOps = schemaKeys.filter((key) => !declaredSet.has(key))

  if (missingFromOps.length > 0) {
    return {
      ok: false,
      report: [
        `Permission Evaluator Drift: PERMISSION_OPS is out of sync with the permissions schema.`,
        '',
        `  Declared in ${PERMISSIONS_SCHEMA_SOURCE} but missing from PERMISSION_OPS`,
        `  in ${PERMISSION_OPS_SOURCE}:`,
        `    ${missingFromOps.join(', ')}`,
        '',
        `  Until PERMISSION_OPS lists them, those keys escape BOTH the group-reference`,
        `  validation and this vacuous-spec check. Add them to the const array.`,
      ].join('\n'),
    }
  }

  // ---------------------------------------------------------------------------
  // Declared keys, per surface.
  // ---------------------------------------------------------------------------
  const surfaceInputs: SurfaceInput[] = PERMISSION_SURFACES.map((surface) => {
    const schemaFile = graph.sourceFile(join(REPO_ROOT, surface.schemaSource))
    const surfaceKeys = surface.anchors.flatMap((anchor) =>
      declaredKeysOf(schemaFile, graph, anchor)
    )
    return {
      surface,
      declared: [...new Set(surfaceKeys)],
      guardKeys:
        surface.computedGate === undefined
          ? []
          : readObjectLiteralKeys(schemaFile, surface.computedGate.guard),
      gateFilePerformsComputedRead: false,
      accessorReads: new Map<string, ReadonlySet<string>>(),
    }
  })

  const allKeys = new Set(surfaceInputs.flatMap((input) => input.declared))
  const allRoots = new Set(PERMISSION_SURFACES.flatMap((surface) => surface.accessorRoots))

  // ---------------------------------------------------------------------------
  // Evidence, gathered from nodes, per file. Kept per FILE so a surface that
  // narrows its evidence with `readsIn` can be served a restricted view.
  // ---------------------------------------------------------------------------
  const evidenceByFile = new Map<string, FileEvidence>()
  const ladderSites: LadderSite[] = []
  const fieldBlockReads: FieldBlockRead[] = []

  for (const [file, sf] of parsed) {
    const rel = relative(REPO_ROOT, file)
    const evidence = collectFileEvidence(sf, rel, allKeys, allRoots)
    evidenceByFile.set(rel, evidence)
    if (!RAW_PERMISSION_VALUE_CONSUMERS.has(rel)) ladderSites.push(...evidence.ladderSites)
    fieldBlockReads.push(...findFieldBlockReads(sf, rel))
  }

  /** Merge the accessor reads of the named files (all files when `undefined`). */
  const readsOver = (
    files: readonly string[] | undefined,
    surfaceName: string
  ): ReadonlyMap<string, ReadonlySet<string>> => {
    const scope =
      files === undefined
        ? [...evidenceByFile.values()]
        : files.map(
            (file) =>
              evidenceByFile.get(file) ??
              fail(`readsIn file ${file} for surface '${surfaceName}' was not parsed`)
          )
    const merged = new Map<string, Set<string>>()
    for (const evidence of scope) {
      for (const [key, roots] of evidence.accessorReads) {
        const set = merged.get(key) ?? new Set<string>()
        for (const root of roots) set.add(root)
        merged.set(key, set)
      }
    }
    return merged
  }

  const resolvedSurfaces: SurfaceInput[] = surfaceInputs.map((input) => {
    const { surface } = input
    const gate = surface.computedGate
    const gateRoots =
      gate === undefined
        ? undefined
        : (
            evidenceByFile.get(gate.in) ??
            fail(`computed-gate file ${gate.in} for surface '${surface.name}' was not parsed`)
          ).computedReadRoots
    return {
      ...input,
      accessorReads: readsOver(surface.readsIn, surface.name),
      gateFilePerformsComputedRead:
        gateRoots !== undefined && surface.accessorRoots.some((root) => gateRoots.has(root)),
    }
  })

  const failures: string[] = []

  // ---------------------------------------------------------------------------
  // 1. Inert keys — declared, read by nothing.
  // ---------------------------------------------------------------------------
  const inert = resolveSurfaceCoverage(resolvedSurfaces, evaluated)
  if (inert.length > 0) {
    const bySurface = new Map<string, string[]>()
    for (const entry of inert) {
      bySurface.set(entry.surface, [...(bySurface.get(entry.surface) ?? []), entry.key])
    }
    failures.push(
      [
        `${inert.length} declared permission key(s) that NOTHING reads`,
        '',
        ...[...bySurface.entries()].map(([name, keys]) => `    ${name}: ${keys.join(', ')}`),
        '',
        `  AppSchema accepts these, \`sovrium validate\` passes on them, and they are`,
        `  enforced by nothing. That is DEC-072 repeating: three bucket actions sat in`,
        `  the schema, validated at startup, and did nothing.`,
        '',
        `  Fix by EITHER enforcing the key (read it off the permission object and put`,
        `  it to \`evaluatePermission\` from @/domain/models/app/auth/permission-evaluation),`,
        `  OR removing it from the schema so no operator can configure a no-op.`,
        '',
        `  NOTE: only reads in CODE count — a key mentioned solely in a doc-comment is`,
        `  not a syntax node, so it cannot be mistaken for evidence.`,
      ].join('\n')
    )
  }

  // ---------------------------------------------------------------------------
  // 2. Hand-rolled `.includes()` ladders.
  // ---------------------------------------------------------------------------
  if (ladderSites.length > 0) {
    failures.push(
      [
        `${ladderSites.length} hand-rolled \`.includes()\` permission ladder(s)`,
        '',
        ...ladderSites
          .slice()
          .sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line)
          .map(
            (site) =>
              `    ${site.file}:${site.line}  ${site.fn}() reads '${site.key}'\n        ${site.snippet}`
          ),
        '',
        `  A permission value is a three-rung ladder ('all' | 'authenticated' | role[]) —`,
        `  not a role list. \`.includes()\` over it is String.prototype.includes on the two`,
        `  literal rungs, so the verdict comes from SUBSTRING matching: \`create: 'all'\``,
        `  denies the anonymous visitor the literal exists to admit, and`,
        `  \`update: 'authenticated'\` admits any role whose name is a substring of the word.`,
        `  It also skips the admin override and the \`group:\` references.`,
        '',
        `  Fix by evaluating through \`evaluatePermission\` from`,
        `  @/domain/models/app/auth/permission-evaluation, naming the undeclared-permission`,
        `  policy explicitly. \`sovrium/no-inline-permission-ladder\` cannot see this shape`,
        `  (its selectors are name-based); this check is that rule's other half.`,
      ].join('\n')
    )
  }

  // ---------------------------------------------------------------------------
  // 3b/3c. The two surfaces the key census cannot see, each a SHAPE rule:
  // `lib/permission-blind-spot-scans.ts` and `lib/self-gated-prefix-scan.ts`.
  // ---------------------------------------------------------------------------
  const prefixes = reviewSelfGatedPrefixes(
    [...parsed].map(([file, sf]) => [posixRelative(REPO_ROOT, file), sf])
  )
  const blindSpotFailures = [reportFieldBlockReads(fieldBlockReads), prefixes.report].filter(
    (report): report is string => report !== undefined
  )
  failures.push(...blindSpotFailures)

  // ---------------------------------------------------------------------------
  // 3. Vacuous spec sites.
  // ---------------------------------------------------------------------------
  const unevaluated = declared.filter((key) => !evaluated.has(key))
  const sites: VacuousPermissionSite[] = []
  if (unevaluated.length > 0) {
    const specFiles = collectSpecFiles(join(REPO_ROOT, SPECS_DIR))
    for (const file of specFiles) {
      const sf = parseModule(file, await readFile(file, 'utf-8'))
      sites.push(...findVacuousPermissionSites(relative(REPO_ROOT, file), sf, unevaluated))
    }
  }

  if (sites.length > 0) {
    const byFile = new Map<string, VacuousPermissionSite[]>()
    for (const site of sites) {
      byFile.set(site.file, [...(byFile.get(site.file) ?? []), site])
    }
    failures.push(
      [
        `${sites.length} vacuous permission spec site(s) in ${byFile.size} file(s)`,
        '',
        `  These permission keys are declared in AppSchema but NO evaluator reads them:`,
        `    ${unevaluated.join(', ')}`,
        '',
        `  A spec configuring one of them proves nothing — the config is inert, so the`,
        `  assertion passes for some other reason. The spec is green; the guarantee is not.`,
        '',
        ...[...byFile.entries()]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([file, fileSites]) =>
            fileSites
              .map((s) => `    ${file}:${s.line}  sets '${s.key}'\n        ${s.snippet}`)
              .join('\n')
          ),
        '',
        `  Fix by EITHER:`,
        `    1. Implementing the evaluator in ${EVALUATORS_SOURCE}`,
        `       (add \`export function has<Key>Permission(...)\` and call it from the`,
        `       application layer), OR`,
        `    2. Removing the inert permission config from the spec, so it no longer`,
        `       reads as coverage for an unenforced key.`,
      ].join('\n')
    )
  }

  if (failures.length > 0) {
    return {
      ok: false,
      report: [
        `Permission Evaluator Drift: ${failures.length} problem(s)`,
        '',
        failures.join('\n\n'),
        '',
        `  Re-run: bun run scripts/drift/check-permission-evaluator-drift.ts`,
      ].join('\n'),
    }
  }

  const surfaceSummary = resolvedSurfaces
    .map(({ surface, declared: keys }) => `${surface.name} (${keys.length})`)
    .join(', ')
  const trailer =
    unevaluated.length === 0
      ? ''
      : `; ${unevaluated.length} key(s) without an evaluator (${unevaluated.join(', ')}), but no spec configures them`
  return {
    ok: true,
    report:
      `Permission Evaluator Drift: every declared permission key is read, no ` +
      `hand-rolled \`.includes()\` ladder remains, and the field-permission block is ` +
      `read only by its ${FIELD_BLOCK_READERS.size} reviewed readers; ` +
      `${prefixes.census} — ` +
      `${surfaceSummary}${trailer}`,
  }
}

/**
 * Declared keys of one surface anchor.
 *
 * A `permission-value` member counts when its initializer references a name
 * that resolves — through imports and local `const` chains — to
 * {@link PERMISSION_VALUE_ROOT}, and does NOT itself contain a `Schema.Struct`.
 * `override: Schema.optional(Schema.Struct({ read: … }))` is a struct OF
 * grants, not a grant: the same rule the runtime applies, where `fields`,
 * `inherit` and `override` configure how a grant resolves and grant nothing.
 */
function declaredKeysOf(
  sf: ts.SourceFile,
  graph: ModuleGraph,
  anchor: SurfaceAnchor
): readonly string[] {
  const members = readStructMembers(sf, anchor.name)
  const keys =
    anchor.memberKind === 'literal-flag'
      ? members.map((member) => member.key)
      : (() => {
          const aliases = graph.aliasNamesIn(sf.fileName)
          return members
            .filter((member) => {
              if (containsMethodCall(member.initializer, 'Struct')) return false
              const names = identifiersIn(member.initializer)
              return [...names].some((name) => aliases.has(name))
            })
            .map((member) => member.key)
        })()
  if (keys.length === 0) {
    return fail(
      `no ${anchor.memberKind} members found under '${anchor.name}' in ` +
        `${relative(REPO_ROOT, sf.fileName)} — the struct was probably renamed or ` +
        `restructured. A surface this check cannot parse is a surface it cannot guard.`
    )
  }
  return keys
}

// =============================================================================
// Standalone CLI shim
// =============================================================================

const main = async (): Promise<void> => {
  const quiet = process.argv.includes('--quiet')
  const outcome = await runPermissionEvaluatorDrift()

  if (!outcome.ok) {
    printStderr(outcome.report)
    process.exit(1)
  }

  if (!quiet) {
    console.log(outcome.report)
  }
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error)
    printStderr(`check-permission-evaluator-drift failed: ${message}`)
    process.exit(2)
  })
}
