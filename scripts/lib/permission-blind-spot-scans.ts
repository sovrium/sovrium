/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The field-level READ surface, which the key census structurally CANNOT see.
 *
 * `check-permission-evaluator-drift.ts` asks one question of six surfaces: is
 * every declared `'all' | 'authenticated' | string[]` key read somewhere?
 * `TablePermissionsSchema.fields` is an array of STRUCTS rather than a ladder,
 * so it is not a `permission-value` member and has this scan of its own. The
 * session reader's is `self-gated-prefix-scan.ts`.
 *
 * The scan below is a SHAPE rule rather than a key census: the defect was not an
 * unread key but a control composed by hand, one file at a time, until the
 * hand-written copies disagreed.
 *
 * Extracted from the main checker so each file stays inside the repo's size
 * budget; the assertions are wired in `runPermissionEvaluatorDrift`.
 */

import ts from 'typescript'
import { enclosingFunctionName, lineOf, snippetOf } from './ts-ast-reader'

/**
 * Split an identifier into lower-cased word segments — the same rule the main
 * checker's accessor-root matching uses, duplicated here rather than exported
 * across the two files because it is three lines and a shared export would
 * couple a scan to the checker's evidence model.
 *
 * `tablePermissions` -> `['table', 'permissions']`. Segment matching, not
 * substring matching: `effectivePerms` yields `['effective', 'perms']` and does
 * NOT match `permissions`.
 */
const identifierSegments = (name: string): readonly string[] =>
  name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)

/** The name a base expression contributes, for accessor-root matching. */
const baseIdentifierName = (node: ts.Expression): string | undefined => {
  const expression = ts.isParenthesizedExpression(node)
    ? node.expression
    : ts.isAsExpression(node) || ts.isNonNullExpression(node)
      ? node.expression
      : node
  if (ts.isIdentifier(expression)) return expression.text
  if (ts.isPropertyAccessExpression(expression)) return expression.name.text
  if (expression !== node) return baseIdentifierName(expression)
  return undefined
}

// =============================================================================
// Field-level read enforcement (assertion 4)
// =============================================================================

/**
 * WHY THE SIX SURFACES ABOVE COULD NOT SEE THIS
 * ---------------------------------------------
 * Every surface above scans `permission-value` members — a schema member whose
 * initializer resolves to the `'all' | 'authenticated' | string[]` ladder. The
 * TABLE surface therefore covers `read`, `create`, `update`, `delete` and
 * `comment`, and stops. `TablePermissionsSchema.fields` is
 * `Schema.Array(FieldPermissionSchema)` — an array of STRUCTS, not a ladder —
 * so the whole field-level surface fell outside the check by construction.
 *
 * That blind spot has a measured cost. While the six surfaces stayed green,
 * FIELD-LEVEL READ was independently implemented FOUR times, and only one of
 * the four carried the built-in default rules: a `viewer` received columns over
 * the SSE stream, over SSR page render and through the AI chat tool that
 * `GET /api/tables/:t/records` strips from the very same table. A green gate
 * next to a broken guarantee — the exact thing this file exists to detect.
 *
 * WHAT IS ASSERTED, AND WHY IT IS A SHAPE RULE
 * --------------------------------------------
 * Not "is `fields` read somewhere" — it plainly was, four times over. The
 * assertion is that NOBODY OUTSIDE THE CANONICAL MODULES READS THE BLOCK AT
 * ALL. Every one of the four divergent filters begins the same way: reach into
 * `table.permissions.fields`, find the entry, decide. Making that reach a
 * reviewed exception is what turns "somebody wrote a fifth one" from something
 * you find in an audit into something you find in CI.
 *
 * A read is any property access named `fields` whose base identifier carries a
 * `permissions` SEGMENT — which is what catches all four historical spellings
 * (`table.permissions.fields`, `table.permissions?.fields`,
 * `tablePermissions?.fields`, and the cast-through-`unknown` form the AI chat
 * projection used).
 *
 * WHAT IT CANNOT SEE
 * ------------------
 * A laundered read: a helper that takes `permissions` as a parameter and
 * returns `fields` would be invisible, exactly as the module docstring's
 * "laundered receivers" note describes for `.includes()`. The rule catches the
 * direct read, not the class.
 */

/**
 * Files permitted to read a `permissions.fields` block directly.
 *
 * Deliberately a short list with a REASON per entry rather than a directory
 * glob. Two of the three categories below are not read-path code at all, and
 * conflating them with the canonical predicate is how a write-side helper grows
 * a read-side branch nobody reviews.
 *
 * A row lives as long as its read: {@link reportFieldBlockReads} fails on a file
 * that no longer reads the block, because its row would excuse the next read
 * somebody adds there.
 */
export const FIELD_BLOCK_READERS: ReadonlyMap<string, string> = new Map([
  // ── The canonical read path ────────────────────────────────────────────────
  [
    'src/domain/models/app/tables/field-read-filter-service.ts',
    "THE canonical field-read predicate — the block's one legitimate read-side home",
  ],
  [
    'src/domain/models/app/tables/read-access-plan-service.ts',
    'the composed read plan; consults the block only to decide whether the built-in default rules apply',
  ],

  // ── Resolution and validation, not access decisions ────────────────────────
  [
    'src/domain/models/app/auth/permission-inheritance-service.ts',
    'inheritance MERGE — combines a parent block with an override; decides nothing',
  ],
  [
    'src/domain/models/app/tables/table-permission-fields-validation.ts',
    'schema validation — checks the block is well-formed, never who may read',
  ],
  [
    'src/domain/models/app/forms/form-prefetch-validation.ts',
    'config validation at load — refuses a form prefetch reading a column some account the form admits may not read; it decides the CONFIG is unsafe, never who may read, and the record itself is read through the records list with the respondent’s own rights',
  ],
  [
    'src/domain/models/app/forms/form-option-source-validation.ts',
    'config validation at load — refuses a hosted form whose table-backed choices would publish a column the table restricts; it decides the CONFIG is unsafe, never who may read, and has no caller to build a read plan for',
  ],
  [
    'src/application/use-cases/admin/organisation-graph-exceptions.ts',
    'the admin Organisation read REPORTS which columns each table narrows and to whom, identically for every admin-tier caller — it decides nobody’s access, and a caller-scoped read plan cannot answer a question that is about the declaration rather than about a reader',
  ],
  [
    'src/application/use-cases/admin/embedded-app-mount.ts',
    'REDACTION, downstream of the plan — `buildReadAccessPlan` has already decided which columns are restricted; the block is then read only to DROP the entries naming them, so the restriction is not itself disclosed in the table a mounted console page carries',
  ],

  // ── Write-side field permissions ───────────────────────────────────────────
  [
    'src/domain/models/app/tables/field-write-permission-service.ts',
    'WRITE-side — reads `fieldPermission.write`, a separate ladder from read; the one rule the records API, the MCP write tools and a hand-started automation run share',
  ],
  [
    'src/domain/models/app/agents/ai-chat-context.ts',
    "renders a field's WRITE access level into the AI context prose; exposes no value",
  ],
])

/** One raw `permissions.fields` read. */
export interface FieldBlockRead {
  readonly file: string
  readonly line: number
  readonly fn: string
  readonly snippet: string
}

/**
 * Find every raw `permissions.fields` read in one module.
 *
 * Exported so the unit test can drive it against a synthetic module — the
 * non-vacuity check this file demands of its own assertions.
 */
export function findFieldBlockReads(sf: ts.SourceFile, relativePath: string): FieldBlockRead[] {
  const reads: FieldBlockRead[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAccessExpression(node) && node.name.text === FIELD_BLOCK_MEMBER) {
      const baseName = baseIdentifierName(node.expression)
      if (
        baseName !== undefined &&
        identifierSegments(baseName).includes(FIELD_BLOCK_ROOT_SEGMENT)
      ) {
        reads.push({
          file: relativePath,
          line: lineOf(sf, node),
          fn: enclosingFunctionName(node),
          snippet: snippetOf(sf, node),
        })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return reads
}

/** The member name a field-permission block is reached through. */
const FIELD_BLOCK_MEMBER = 'fields'

/** The identifier segment the base must carry for the read to be a PERMISSION read. */
const FIELD_BLOCK_ROOT_SEGMENT = 'permissions'

// =============================================================================
// Reports
// =============================================================================

/** The report for reviewed readers that read the block no more, or `undefined`. */
const reportIdleReaders = (
  reads: readonly FieldBlockRead[],
  readers: ReadonlyMap<string, string>
): string | undefined => {
  const reading = new Set(reads.map(({ file }) => file))
  const idle = [...readers.keys()].filter((file) => !reading.has(file))
  if (idle.length === 0) return undefined
  return [
    `${idle.length} FIELD_BLOCK_READERS row(s) whose file no longer reads \`permissions.fields\``,
    '',
    ...idle.map((file) => `    ${file}`),
    '',
    `  The row would excuse the next raw read somebody adds there, unreviewed.`,
    `  Remove it from scripts/lib/permission-blind-spot-scans.ts.`,
  ].join('\n')
}

/**
 * The failure report for every raw `permissions.fields` read of `src/`: those
 * outside the reviewed readers, and the readers left without one. `undefined`
 * when both lists are empty.
 */
export const reportFieldBlockReads = (
  reads: readonly FieldBlockRead[],
  readers: ReadonlyMap<string, string> = FIELD_BLOCK_READERS
): string | undefined => {
  const reports = [
    reportUnreviewedReads(reads.filter(({ file }) => !readers.has(file))),
    reportIdleReaders(reads, readers),
  ].filter((report) => report !== undefined)
  return reports.length === 0 ? undefined : reports.join('\n\n')
}

/** The report for reads outside the reviewed readers, or `undefined`. */
const reportUnreviewedReads = (reads: readonly FieldBlockRead[]): string | undefined => {
  if (reads.length === 0) return undefined
  const byFile = new Map<string, FieldBlockRead[]>()
  for (const read of reads) {
    byFile.set(read.file, [...(byFile.get(read.file) ?? []), read])
  }
  return [
    `${reads.length} raw \`permissions.fields\` read(s) in ${byFile.size} file(s) outside the canonical modules`,
    '',
    ...[...byFile.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([file, fileReads]) =>
        fileReads.map((r) => `    ${file}:${r.line}  in ${r.fn}\n        ${r.snippet}`).join('\n')
      ),
    '',
    `  Reaching into the field-permission block directly is how field-level READ`,
    `  came to be implemented FOUR times, of which exactly one carried the built-in`,
    `  default rules. A \`viewer\` received columns over SSE, over SSR page render and`,
    `  through the AI chat tool that GET /api/tables/:t/records strips from the same`,
    `  table — while every permission surface this checker knew about stayed green.`,
    '',
    `  Fix by EITHER:`,
    `    1. Going through the composed read plan — \`buildReadAccessPlan\` in`,
    `       src/domain/models/app/tables/read-access-plan-service.ts — which returns the table gate,`,
    `       the column whitelist, the row predicate and the soft-delete scope`,
    `       together, so a surface cannot compose three of the four by accident; or`,
    `    2. Adding the file to FIELD_BLOCK_READERS with a REASON, if the read is not`,
    `       an access decision (inheritance merge, schema validation, a permissions`,
    `       report) or belongs to the WRITE ladder.`,
  ].join('\n')
}
