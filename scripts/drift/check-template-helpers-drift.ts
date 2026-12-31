/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Template Helper Drift Checker (standalone) — ENFORCING
 *
 * Enforcement status
 * ------------------
 * This check FAILS the build on any census finding. Every date helper is backed
 * by `src/domain/kernel/format/date-tokens.ts`.
 *
 * Binds the two independently-editable declarations of the Handlebars template
 * helper surface, which have no mechanical link between them:
 *
 *   1. DECLARED — the `*_HELPERS` constants in
 *      `src/domain/models/app/automations/template.ts`. These are the domain
 *      layer's statement of what an operator may write in a template string.
 *   2. REGISTERED — the `hbs.registerHelper('<name>', …)` calls in
 *      `src/infrastructure/templates/handlebars-helpers.ts`. These are what the
 *      engine can actually evaluate.
 *
 * Why this exists
 * ---------------
 * Nothing validates a template against the declared list. `TemplateStringSchema`
 * is a bare `Schema.String`, so a template naming a helper that was never
 * registered passes config validation, boots clean, and ships.
 *
 * And it fails SILENTLY. `template-engine.ts` swallows both compile failures and
 * helper failures, returning the raw template string, logged only under
 * `DEBUG=sovrium:templates`. So an operator who writes
 *
 *     {{toTimezone createdAt "Europe/Paris"}}
 *
 * gets no config error, no runtime error, and no log — just a wrong value in
 * production.
 *
 * What it asserts
 * ---------------
 * A. DECLARED → REGISTERED: every name in every `*_HELPERS` constant is
 *    registered on the engine. A declared-but-unregistered helper is the silent
 *    wrong-value bug above.
 * B. REGISTERED → DECLARED: every registered helper appears in exactly one
 *    `*_HELPERS` constant. An unregistered-but-working helper is a capability
 *    operators cannot discover from the schema, and a duplicate listing makes
 *    the category constants ambiguous about which category owns a name.
 *
 * Both are read from the TypeScript AST, never from a regex over source text —
 * the same rule `check-sandbox-globals-drift.ts` follows, and for the same
 * reason: a regex over `registerHelper\(` silently misses a renamed receiver or
 * a helper registered through a wrapper, and reports green.
 *
 * Pattern doc: `docs/architecture/patterns/template-helper-surface.md`.
 *
 * Exit codes: 0 clean, 1 census findings OR the check could not read its own
 * inputs (anti-vacuity floor), 2 the check itself threw.
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import ts from 'typescript'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { floorViolationMessage } from '../lib/drift/floors'
import { scopeNote } from '../lib/tool-output'
import { parseModule } from '../lib/ts-ast-reader'
import type { DriftOutcome } from '../lib/drift-types'

const REPO_ROOT = join(import.meta.dir, '..', '..')

// Exported so a unit test can build a synthetic corpus at the exact paths
// `runTemplateHelpersDrift(root)` reads, and exercise the missing / undeclared
// / duplicate assertions without depending on the real 131-helper surface.
export const DECLARED_SOURCE = 'src/domain/models/app/automations/template.ts'
export const REGISTERED_SOURCE = 'src/infrastructure/templates/handlebars-helpers.ts'

/** Matches the category constants (`TEXT_HELPERS`, `DATE_HELPERS`, …). */
const HELPERS_CONSTANT_PATTERN = /^[A-Z0-9_]+_HELPERS$/

/**
 * `ALL_HELPERS` is a spread AGGREGATE of the category constants, not a
 * declaration of names. Including it would double-count every entry and make
 * assertion B's "exactly one constant" rule impossible to satisfy.
 */
const AGGREGATE_CONSTANTS: ReadonlySet<string> = new Set(['ALL_HELPERS'])

/**
 * The Handlebars built-ins. `registerHelper` is not the only way a name becomes
 * callable in a template — these ship with the engine, so a template using them
 * works whether or not Sovrium registers anything. They are deliberately NOT
 * required to appear in a `*_HELPERS` constant: those constants describe
 * SOVRIUM's helper vocabulary, and claiming ownership of the engine's built-ins
 * would misreport where they come from.
 *
 * Listed so assertion B does not flag a deliberate override of one.
 */
const HANDLEBARS_BUILTINS: ReadonlySet<string> = new Set([
  'if',
  'unless',
  'each',
  'with',
  'lookup',
  'log',
  'blockHelperMissing',
  'helperMissing',
])

/**
 * Anti-vacuity floors. Every assertion below reports over lists extracted from
 * an AST; if an extractor silently returns nothing — a rename, a restructure, a
 * TypeScript API change — "no drift found" is technically true and completely
 * meaningless. So these fail LOUD rather than reporting a clean surface.
 *
 * Set well below current counts: they catch collapse, not shrinkage.
 */
const MIN_HELPER_CONSTANTS = 6
const MIN_DECLARED_HELPERS = 60
const MIN_REGISTERED_HELPERS = 40

/** Where this check's contract and its scope limits are written down. */
const STATUS_DOC = 'docs/architecture/patterns/template-helper-surface.md'

/**
 * What this check does NOT see, printed on every run alongside the census.
 *
 * Stated unconditionally, and on a PASSING run too, because the danger of a
 * green census is precisely that a reader takes it for a clean surface. These
 * gaps survive enforcement — a registered helper can still be arity-broken.
 */
const SCOPE_NOTES: readonly string[] = [
  'registration is not BEHAVIOUR — arity, argument order, return type and correctness are unchecked, so `{{addDays x}}` with a missing argument registers, resolves, and still produces garbage; that half is covered by the unit tests in `src/infrastructure/templates/handlebars-helpers*.test.ts`, not here',
  'no shipped config is validated against the vocabulary — `TemplateStringSchema` is a bare `Schema.String`, and tightening it is the real operator-facing fix, not attempted here',
  'helpers registered dynamically (a name computed at runtime rather than written as a string literal) are invisible to the AST extractor',
]

// =============================================================================
// Extraction — every input is read from the AST, never from a regex over text
// =============================================================================

export interface DeclaredHelper {
  readonly name: string
  /** The `*_HELPERS` constant that declares it — used to report duplicates. */
  readonly constant: string
}

/**
 * Read every `export const <X>_HELPERS = [ '…', … ] as const` entry.
 *
 * Only string literals count. A computed or spread element cannot be resolved
 * statically, and silently skipping one would under-report; the aggregate
 * `ALL_HELPERS` is the only spread form here and is excluded by name.
 */
export const extractDeclaredHelpers = (source: string): readonly DeclaredHelper[] => {
  const sourceFile = parseModule(DECLARED_SOURCE, source)
  const collected: DeclaredHelper[] = []
  const visit = (node: ts.Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      HELPERS_CONSTANT_PATTERN.test(node.name.text) &&
      !AGGREGATE_CONSTANTS.has(node.name.text) &&
      node.initializer !== undefined
    ) {
      const constant = node.name.text
      // `[…] as const` wraps the array literal in an AsExpression.
      const initializer = ts.isAsExpression(node.initializer)
        ? node.initializer.expression
        : node.initializer
      if (ts.isArrayLiteralExpression(initializer)) {
        for (const element of initializer.elements) {
          if (ts.isStringLiteral(element)) {
            collected.push({ name: element.text, constant })
          }
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return collected
}

/**
 * Read every `<receiver>.registerHelper('<name>', …)` call.
 *
 * The receiver is deliberately NOT pinned to a particular identifier: the
 * registrations run through a `Hbs`-typed parameter (`hbs`), and pinning the
 * name would turn a harmless rename into a silent green. Matching on the
 * METHOD name is the stable half.
 */
export const extractRegisteredHelpers = (source: string): readonly string[] => {
  const sourceFile = parseModule(REGISTERED_SOURCE, source)
  const collected: string[] = []
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'registerHelper'
    ) {
      const firstArgument = node.arguments[0]
      if (firstArgument !== undefined && ts.isStringLiteral(firstArgument)) {
        collected.push(firstArgument.text)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return collected
}

// =============================================================================
// Report
// =============================================================================

/**
 * A below-floor reading, rendered as a FAILED OUTCOME rather than a throw.
 *
 * Deliberately not `assertFloor`: this check's contract is exit code 1 with a
 * report, and a throw would surface as code 2 (a broken gate) for what is a
 * legitimate, documented verdict. The floor's own SENTENCE still comes from the
 * kit — that is the part every hand-written copy got slightly differently.
 */
const vacuityReport = (what: string, found: number, floor: number): DriftOutcome => ({
  ok: false,
  report: [
    floorViolationMessage({
      check: 'Template Helper Drift',
      name: `${what} extracted`,
      actual: found,
      min: floor,
      why: 'Every assertion in this check reports over AST-extracted lists, so a list that collapses to almost nothing makes "no drift found" technically true and meaningless.',
    }) ?? '',
    '',
    `  Either the source was restructured and the extractor needs updating, in`,
    `    scripts/drift/check-template-helpers-drift.ts`,
    `  or the floor should be lowered deliberately.`,
  ].join('\n'),
})

const undeliveredReport = (missing: readonly DeclaredHelper[]): string => {
  const byConstant = new Map<string, string[]>()
  for (const { name, constant } of missing) {
    byConstant.set(constant, [...(byConstant.get(constant) ?? []), name])
  }
  return [
    `Template Helper Drift: ${missing.length} declared helper(s) the engine never registers`,
    '',
    ...[...byConstant.entries()].map(([constant, names]) => `    ${constant}: ${names.join(', ')}`),
    '',
    `  These are declared in`,
    `    ${DECLARED_SOURCE}`,
    `  but no \`registerHelper\` call in`,
    `    ${REGISTERED_SOURCE}`,
    `  ever creates them.`,
    '',
    `  Nothing catches this at config time — \`TemplateStringSchema\` is a bare`,
    `  \`Schema.String\`, so a template naming one of these validates cleanly and`,
    `  boots. And nothing catches it at RUN time either: the template engine`,
    `  swallows compile and helper failures and returns the raw template string,`,
    `  logged only under \`DEBUG=sovrium:templates\`. The operator gets a wrong`,
    `  value in production with no error anywhere.`,
    '',
    `  Fix by EITHER implementing the helper in ${REGISTERED_SOURCE},`,
    `  OR removing its name from the \`*_HELPERS\` constant — a name the engine`,
    `  cannot evaluate is a promise the product does not keep.`,
  ].join('\n')
}

const undeclaredReport = (names: readonly string[]): string =>
  [
    `Template Helper Drift: ${names.length} registered helper(s) missing from the declared surface`,
    '',
    ...names.map((name) => `    ${name}`),
    '',
    `  These are registered on the engine in`,
    `    ${REGISTERED_SOURCE}`,
    `  so templates can use them — but they appear in no \`*_HELPERS\` constant in`,
    `    ${DECLARED_SOURCE}`,
    '',
    `  That makes them undiscoverable: the constants are the domain layer's`,
    `  statement of the template vocabulary, and anything absent from them is a`,
    `  capability operators cannot find and reviewers cannot audit.`,
    '',
    `  Fix by adding each to the appropriate category constant, or by removing the`,
    `  registration if the helper was not meant to be part of the surface.`,
  ].join('\n')

const duplicateReport = (entries: readonly (readonly [string, readonly string[]])[]): string =>
  [
    `Template Helper Drift: ${entries.length} helper(s) declared in more than one constant`,
    '',
    ...entries.map(([name, constants]) => `    ${name}  →  ${constants.join(', ')}`),
    '',
    `  Each helper must belong to exactly one category in`,
    `    ${DECLARED_SOURCE}`,
    `  Duplicates make \`ALL_HELPERS\` count a name twice and leave the category`,
    `  boundaries ambiguous. Keep the listing in the category that owns it.`,
  ].join('\n')

// =============================================================================
// Orchestrated entry point
// =============================================================================

export const runTemplateHelpersDrift = async (root: string = REPO_ROOT): Promise<DriftOutcome> => {
  const [declaredSource, registeredSource] = await Promise.all([
    readFile(join(root, DECLARED_SOURCE), 'utf-8'),
    readFile(join(root, REGISTERED_SOURCE), 'utf-8'),
  ])

  const declared = extractDeclaredHelpers(declaredSource)
  const registered = extractRegisteredHelpers(registeredSource)

  const constantCount = new Set(declared.map((d) => d.constant)).size
  if (constantCount < MIN_HELPER_CONSTANTS) {
    return vacuityReport(
      `\`*_HELPERS\` constant(s) from ${DECLARED_SOURCE}`,
      constantCount,
      MIN_HELPER_CONSTANTS
    )
  }
  if (declared.length < MIN_DECLARED_HELPERS) {
    return vacuityReport(
      `declared helper(s) from ${DECLARED_SOURCE}`,
      declared.length,
      MIN_DECLARED_HELPERS
    )
  }
  if (registered.length < MIN_REGISTERED_HELPERS) {
    return vacuityReport(
      `registered helper(s) from ${REGISTERED_SOURCE}`,
      registered.length,
      MIN_REGISTERED_HELPERS
    )
  }

  const registeredSet = new Set(registered)
  const declaredSet = new Set(declared.map((d) => d.name))

  // (A) Declared → registered. The silent wrong-value bug.
  const missing = declared.filter((d) => !registeredSet.has(d.name))

  // (B) Registered → declared, and declared exactly once.
  const undeclared = [...new Set(registered)].filter(
    (name) => !declaredSet.has(name) && !HANDLEBARS_BUILTINS.has(name)
  )
  const constantsByName = new Map<string, string[]>()
  for (const { name, constant } of declared) {
    constantsByName.set(name, [...(constantsByName.get(name) ?? []), constant])
  }
  const duplicates = [...constantsByName.entries()]
    .filter(([, constants]) => constants.length > 1)
    .map(([name, constants]) => [name, constants] as const)

  // Reported TOGETHER rather than fail-fast: one edit commonly trips more than
  // one assertion (renaming a helper trips A and B at once), and
  // short-circuiting would cost two remediation rounds for a single change.
  const sections = [
    missing.length > 0 ? undeliveredReport(missing) : '',
    undeclared.length > 0 ? undeclaredReport(undeclared) : '',
    duplicates.length > 0 ? duplicateReport(duplicates) : '',
  ].filter((section) => section !== '')

  const report =
    sections.length > 0
      ? `${sections.join('\n\n')}\n\n  Re-run: bun run scripts/drift/check-template-helpers-drift.ts`
      : `Template Helper Drift: all ${declared.length} declared helper(s) across ${constantCount} ` +
        `categor(ies) are registered, and all ${registeredSet.size} registered helper(s) are declared`

  // The scope line prints unconditionally, pass or fail. The orchestrator
  // surfaces `report` ONLY for a FAILED check, so printing the limits only on
  // failure would mean never printing them on the runs that matter — the green
  // ones, where a clean census is most likely to be mistaken for a clean
  // surface. (`Island Props Forwarding` precedent.)
  scopeNote(
    'template-helpers-drift',
    `  Template Helper Drift — ${declared.length - missing.length} of ${declared.length} ` +
      `declared helper(s) across ${constantCount} categor(ies) are registered; ` +
      `${missing.length} are NOT; ${undeclared.length} registered helper(s) are declared nowhere; ` +
      `${duplicates.length} declared in more than one constant. See ${STATUS_DOC}. ` +
      `Not covered: ${SCOPE_NOTES.join('; ')}.`
  )

  // ENFORCING: any census finding fails the build. The anti-vacuity floors
  // above return `ok: false` for a different reason — they detect this check's
  // OWN breakage rather than the drift it surveys — and are deliberately left
  // separate so a collapsed extractor cannot masquerade as a clean census.
  return { ok: sections.length === 0, report }
}

// =============================================================================
// Standalone CLI shim
// =============================================================================

const main = async (): Promise<void> => {
  const outcome = await runTemplateHelpersDrift()

  // `ok: false` means either a census finding or a tripped anti-vacuity floor.
  // Both carry their detail in `report`, which the summary line above does not
  // include, so it is printed here rather than duplicated unconditionally.
  if (!outcome.ok) {
    printStderr(outcome.report)
    process.exit(1)
  }
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error)
    printStderr(`check-template-helpers-drift failed: ${message}`)
    process.exit(2)
  })
}
