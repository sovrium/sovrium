/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { formatText } from '../lib/format'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import {
  DESCRIBE_PATTERN,
  SPEC_ID_PATTERN,
  TEST_FIXME_PATTERN,
  TEST_PATTERN,
  analyzeFile,
  buildCoverageEquivalenceClasses,
  buildImmediateChildrenMap,
  buildStructuralPathsSet,
  classifyStoryBySpecState,
  computeSchemaPathFingerprint,
  criterionTitleOverlap,
  deriveExpectedSpecPath,
  findUserStoryFiles,
  isTemplateAppsNonStoryFile,
  templateStorySlug,
  validateUSIdConsistency,
  dedupeCoverageEntriesByFingerprint,
  extractRegressionStepTitles,
  acceptedCompositionNames,
  detectOrphanedSpecIds,
  extractApiRouteStructure,
  extractAllSchemaPropertyNames,
  extractCheckableYamlKeys,
  extractHttpStatusCodes,
  findCriterionTitleMismatches,
  findDiscriminatedUnions,
  findNonSequentialSpecIds,
  getIndexReexportedBaseNames,
  hasAssertionCall,
  isApiRouteActionSegment,
  isObjectUnionSchema,
  isRegressionSpecId,
  isSimpleSchemaProperty,
  parseFeaturesStatusRow,
  parseUserStoryFile,
  plannedFeatureHasOwnedSpecs,
  singularizeFolderName,
  splitMarkdownTableCells,
  stripOptionalNull,
  stripSpecIdPrefix,
  updateAcceptanceCriteriaTables,
  validateACGranularity,
  validateNameMirroring,
  validatePropertyUsCoverage,
  validateYamlConfigCoherence,
  validateYamlKeyTypos,
  type DiscriminatedUnionInfo,
  type NameMirroringIssue,
  type PropertyCoverageEntry,
  type UserStoryFileValidation,
} from './check-progress'
import { extractValidPaths, foldRecursivePath, schemaRefOf } from './schema-paths'

/** Every scratch directory this file creates, removed once its tests finish. */
const scratchDirs: string[] = []
const trackScratch = (dir: string): string => {
  scratchDirs.push(dir)
  return dir
}
afterAll(() => {
  for (const dir of scratchDirs) rmSync(dir, { recursive: true, force: true })
})

// Walks the REAL repository tree (not a fixture), so its cost scales with the
// tree and with machine load: green alone in 1-3 s, but past Bun's 5 s default
// in a full unit run on a loaded machine. `setDefaultTimeout` is FILE-scoped
// (verified: it does not leak into the next file of the same `bun test`
// process), so the rest of the suite keeps 5 s.
setDefaultTimeout(REAL_TREE_TEST_TIMEOUT_MS)

// ─── SPEC_ID_PATTERN ──────────────────────────────────────────────
//
// A file split into parallel @regression tests names them
// `<PREFIX>-REGRESSION-1/-2/-3`. The ordinal MUST be captured inside the group,
// or the siblings collapse to a single id `<PREFIX>-REGRESSION` and are flagged as
// duplicates.

/** Extract the captured spec ID from a test name, or null. */
const extract = (testName: string): string | null => testName.match(SPEC_ID_PATTERN)?.[1] ?? null

describe('SPEC_ID_PATTERN', () => {
  test('captures a numbered spec ID', () => {
    expect(extract('API-TABLES-CREATE-001: user creates a table')).toBe('API-TABLES-CREATE-001')
  })

  test('captures a plain regression spec ID', () => {
    expect(extract('API-TABLES-REGRESSION: full workflow')).toBe('API-TABLES-REGRESSION')
  })

  test('captures split parallel regression siblings with distinct IDs', () => {
    expect(extract('MIGRATION-SYSTEM-REGRESSION-1: checksum + rollback workflow')).toBe(
      'MIGRATION-SYSTEM-REGRESSION-1'
    )
    expect(extract('MIGRATION-SYSTEM-REGRESSION-2: rollback + audit workflow')).toBe(
      'MIGRATION-SYSTEM-REGRESSION-2'
    )
    expect(extract('MIGRATION-SYSTEM-REGRESSION-3: error-handling workflow')).toBe(
      'MIGRATION-SYSTEM-REGRESSION-3'
    )
  })

  test('split regression siblings are NOT collapsed to the same ID (no duplicate false positive)', () => {
    const ids = [
      'MIGRATION-SCHEMA-EVOLUTION-STRUCTURE-REGRESSION-1: part one',
      'MIGRATION-SCHEMA-EVOLUTION-STRUCTURE-REGRESSION-2: part two',
      'MIGRATION-SCHEMA-EVOLUTION-STRUCTURE-REGRESSION-3: part three',
    ].map(extract)
    expect(new Set(ids).size).toBe(3)
  })

  test('captures multi-digit ordinal regression siblings', () => {
    expect(extract('CLI-AGENTS-REGRESSION-12: workflow')).toBe('CLI-AGENTS-REGRESSION-12')
  })
})

// ─── isRegressionSpecId ───────────────────────────────────────────

describe('isRegressionSpecId', () => {
  test('recognizes a plain regression spec ID', () => {
    expect(isRegressionSpecId('API-TABLES-REGRESSION')).toBe(true)
  })

  test('recognizes split parallel regression siblings', () => {
    expect(isRegressionSpecId('MIGRATION-SYSTEM-REGRESSION-1')).toBe(true)
    expect(isRegressionSpecId('MIGRATION-SYSTEM-REGRESSION-2')).toBe(true)
    expect(isRegressionSpecId('MIGRATION-SYSTEM-REGRESSION-3')).toBe(true)
  })

  test('does NOT classify a numbered spec ID as regression', () => {
    expect(isRegressionSpecId('API-TABLES-CREATE-001')).toBe(false)
  })

  test('does NOT match REGRESSION as a non-suffix substring', () => {
    expect(isRegressionSpecId('API-REGRESSION-TABLES-001')).toBe(false)
  })
})

// ─── isApiRouteActionSegment ──────────────────────────────────────
//
// Hyphenated segments such as `user-views` and `user-table-preferences` are
// sub-resources, unless the FIRST hyphen fragment is a known action verb root.
// Excluding every hyphenated segment would report their schema files as
// orphans.

describe('isApiRouteActionSegment', () => {
  test('identifies single-word action segments', () => {
    expect(isApiRouteActionSegment('batch')).toBe(true)
    expect(isApiRouteActionSegment('admin')).toBe(true)
    expect(isApiRouteActionSegment('verify')).toBe(true)
  })

  test('identifies hyphenated action endpoints by verb-prefix', () => {
    expect(isApiRouteActionSegment('sign-in')).toBe(true)
    expect(isApiRouteActionSegment('sign-out')).toBe(true)
    expect(isApiRouteActionSegment('sign-up')).toBe(true)
    expect(isApiRouteActionSegment('create-user')).toBe(true)
    expect(isApiRouteActionSegment('set-role')).toBe(true)
    expect(isApiRouteActionSegment('set-user-password')).toBe(true)
    expect(isApiRouteActionSegment('accept-invitation')).toBe(true)
    expect(isApiRouteActionSegment('revoke-other-sessions')).toBe(true)
    expect(isApiRouteActionSegment('change-password')).toBe(true)
    expect(isApiRouteActionSegment('reset-password')).toBe(true)
    expect(isApiRouteActionSegment('list-sessions')).toBe(true)
    expect(isApiRouteActionSegment('verify-totp')).toBe(true)
    expect(isApiRouteActionSegment('verify-backup-code')).toBe(true)
    expect(isApiRouteActionSegment('stop-impersonating')).toBe(true)
    expect(isApiRouteActionSegment('request-password-reset')).toBe(true)
    expect(isApiRouteActionSegment('impersonate-user')).toBe(true)
    expect(isApiRouteActionSegment('purge-due')).toBe(true)
  })

  test('treats noun-first hyphenated segments as sub-resources', () => {
    expect(isApiRouteActionSegment('user-views')).toBe(false)
    expect(isApiRouteActionSegment('user-preferences')).toBe(false)
    expect(isApiRouteActionSegment('user-table-preferences')).toBe(false)
    expect(isApiRouteActionSegment('active-scope')).toBe(false)
    expect(isApiRouteActionSegment('magic-link')).toBe(false)
    expect(isApiRouteActionSegment('two-factor')).toBe(false)
    expect(isApiRouteActionSegment('shared-views')).toBe(false)
  })

  test('treats non-hyphenated nouns as sub-resources', () => {
    expect(isApiRouteActionSegment('records')).toBe(false)
    expect(isApiRouteActionSegment('comments')).toBe(false)
    expect(isApiRouteActionSegment('webhooks')).toBe(false)
    expect(isApiRouteActionSegment('views')).toBe(false)
  })

  // A literal `preferences` segment is a sub-resource, not an action.
  test('treats literal `preferences` as a sub-resource, not an action', () => {
    expect(isApiRouteActionSegment('preferences')).toBe(false)
  })

  test('reads `deliveries` as an action only beneath `webhooks`', () => {
    expect(isApiRouteActionSegment('deliveries', 'webhooks')).toBe(true)
    expect(isApiRouteActionSegment('deliveries', 'signatures')).toBe(false)
    expect(isApiRouteActionSegment('deliveries')).toBe(false)
  })

  test('excludes path params and empty strings', () => {
    expect(isApiRouteActionSegment(':id')).toBe(true)
    expect(isApiRouteActionSegment(':tableId')).toBe(true)
    expect(isApiRouteActionSegment('')).toBe(true)
  })
})

// ─── extractApiRouteStructure ─────────────────────────────────────

/**
 * Build a minimal UserStoryFileValidation stub with only the fields the
 * extractor reads. The validator parses `> **API Routes**: ...` blockquote
 * headers via FILE_HEADER_API_ROUTES_PATTERN.
 */
const stubFile = (rawContent: string): UserStoryFileValidation => ({
  path: '/tmp/stub.md',
  relativePath: 'stub.md',
  hasH1: true,
  hasFeatureArea: true,
  stories: [],
  issues: [],
  rawContent,
})

describe('extractApiRouteStructure', () => {
  test('keeps a webhook `deliveries` log out of the sub-resources', () => {
    const file = stubFile(
      '> **API Routes**: `GET /api/tables/:tableId/webhooks/:webhookName/deliveries/:deliveryId`'
    )
    const subs = extractApiRouteStructure([file]).get('tables')
    expect(subs?.has('webhooks')).toBe(true)
    expect(subs?.has('deliveries')).toBe(false)
  })

  test('reads `deliveries` under another resource as a sub-resource', () => {
    const file = stubFile('> **API Routes**: `GET /api/signatures/deliveries/:token/:file`')
    const structure = extractApiRouteStructure([file])
    expect(structure.get('signatures')?.has('deliveries')).toBe(true)
  })

  test('recognizes hyphenated sub-resource `user-views` under tables/', () => {
    const file = stubFile(
      '> **API Routes**: `GET /api/tables/:tableId/user-views`, `POST /api/tables/:tableId/user-views`'
    )
    const structure = extractApiRouteStructure([file])
    expect(structure.get('tables')?.has('user-views')).toBe(true)
  })

  test('recognizes hyphenated sub-resource `user-preferences` under tables/', () => {
    const file = stubFile(
      '> **API Routes**: `GET /api/tables/:tableId/user-preferences`, `PUT /api/tables/:tableId/user-preferences`'
    )
    const structure = extractApiRouteStructure([file])
    expect(structure.get('tables')?.has('user-preferences')).toBe(true)
  })

  test('recognizes triple-hyphenated sub-resource `user-table-preferences`', () => {
    const file = stubFile('> **API Routes**: `GET /api/tables/:tableId/user-table-preferences`')
    const structure = extractApiRouteStructure([file])
    expect(structure.get('tables')?.has('user-table-preferences')).toBe(true)
  })

  test('does NOT recognize `purge-due` as a sub-resource (it is an action)', () => {
    const file = stubFile('> **API Routes**: `POST /api/account/purge-due`')
    const structure = extractApiRouteStructure([file])
    expect(structure.get('account')?.has('purge-due')).toBeFalsy()
  })

  test('does NOT recognize auth action endpoints as sub-resources', () => {
    const file = stubFile(
      '> **API Routes**: `POST /api/auth/sign-in/email`, `POST /api/auth/admin/create-user`, `POST /api/auth/admin/set-role`'
    )
    const structure = extractApiRouteStructure([file])
    const authSubs = structure.get('auth') ?? new Set<string>()
    expect(authSubs.has('sign-in')).toBe(false)
    expect(authSubs.has('create-user')).toBe(false)
    expect(authSubs.has('set-role')).toBe(false)
  })

  test('recognizes `shared-views` as a sub-resource (Phase 6/8 territory)', () => {
    const file = stubFile('> **API Routes**: `GET /api/shared-views/:viewId`')
    const structure = extractApiRouteStructure([file])
    expect(structure.get('shared-views')).toBeDefined()
  })

  test('still recognizes plain non-hyphenated sub-resources', () => {
    const file = stubFile(
      '> **API Routes**: `GET /api/tables/:tableId/records`, `POST /api/tables/:tableId/comments`'
    )
    const structure = extractApiRouteStructure([file])
    expect(structure.get('tables')?.has('records')).toBe(true)
    expect(structure.get('tables')?.has('comments')).toBe(true)
  })

  test('combines results across multiple files into one domain set', () => {
    const fileA = stubFile('> **API Routes**: `GET /api/tables/:tableId/records`')
    const fileB = stubFile('> **API Routes**: `GET /api/tables/:tableId/user-views`')
    const structure = extractApiRouteStructure([fileA, fileB])
    const tableSubs = structure.get('tables')
    expect(tableSubs?.has('records')).toBe(true)
    expect(tableSubs?.has('user-views')).toBe(true)
  })

  test('recognizes `CRUD` shorthand method token', () => {
    const file = stubFile('> **API Routes**: `CRUD /api/tables/:tableId/user-views`')
    const structure = extractApiRouteStructure([file])
    expect(structure.get('tables')?.has('user-views')).toBe(true)
  })

  test('recognizes pipe-alternation method tokens (`GET|PUT`)', () => {
    const file = stubFile('> **API Routes**: `GET|PUT /api/tables/:tableId/user-preferences`')
    const structure = extractApiRouteStructure([file])
    expect(structure.get('tables')?.has('user-preferences')).toBe(true)
  })

  test('matches the exact runtime-views.md header verbatim', () => {
    // This is the literal header from
    // docs/user-stories/as-end-user/pages/data-components/runtime-views.md.
    const file = stubFile(
      '> **API Routes**: `CRUD /api/tables/:tableId/user-views`, `GET|PUT /api/tables/:tableId/user-preferences`'
    )
    const structure = extractApiRouteStructure([file])
    const tableSubs = structure.get('tables')
    expect(tableSubs?.has('user-views')).toBe(true)
    expect(tableSubs?.has('user-preferences')).toBe(true)
  })

  // The canonical user-preferences route is recognized as a sub-resource of
  // `tables/` even with the `:tableId` param in the path.
  test('recognizes `/api/tables/:tableId/user-preferences` as a sub-resource', () => {
    const file = stubFile(
      '> **API Routes**: `GET /api/tables/:tableId/user-preferences`, `PATCH /api/tables/:tableId/user-preferences`, `DELETE /api/tables/:tableId/user-preferences`'
    )
    const structure = extractApiRouteStructure([file])
    expect(structure.get('tables')?.has('user-preferences')).toBe(true)
  })

  // API_ROUTE_ENTRY_PATTERN recognizes HEAD and OPTIONS method tokens (single
  // and pipe-alternated).
  test('recognizes `HEAD` method token', () => {
    const file = stubFile('> **API Routes**: `HEAD /api/tables/:tableId/records`')
    const structure = extractApiRouteStructure([file])
    expect(structure.get('tables')?.has('records')).toBe(true)
  })

  test('recognizes `OPTIONS` method token', () => {
    const file = stubFile('> **API Routes**: `OPTIONS /api/tables/:tableId/records`')
    const structure = extractApiRouteStructure([file])
    expect(structure.get('tables')?.has('records')).toBe(true)
  })

  test('recognizes pipe-alternation including HEAD/OPTIONS (`GET|HEAD|OPTIONS`)', () => {
    const file = stubFile('> **API Routes**: `GET|HEAD|OPTIONS /api/tables/:tableId/user-views`')
    const structure = extractApiRouteStructure([file])
    expect(structure.get('tables')?.has('user-views')).toBe(true)
  })
})

// ─── splitMarkdownTableCells ──────────────────────────────────────
//
// Split on a raw `|`, a row whose cell embeds a GFM-escaped pipe (`\|`) would
// have its columns miscounted. The helper splits only on UNescaped pipes and
// restores `\|` to a literal `|`.

describe('splitMarkdownTableCells', () => {
  test('a cell containing an escaped pipe parses as ONE column, not two', () => {
    // Raw markdown line: `| a \| b | x |` — the `a \| b` cell embeds a literal pipe.
    const line = '| a \\| b | x |'
    const cells = splitMarkdownTableCells(line).filter((c) => c.trim().length > 0)
    expect(cells.length).toBe(2)
    expect(cells[0]?.trim()).toBe('a | b')
    expect(cells[1]?.trim()).toBe('x')
  })

  test('a plain 3-column header still splits into 3 cells', () => {
    const cells = splitMarkdownTableCells('| Spec ID | Criterion | Status |').filter(
      (c) => c.trim().length > 0
    )
    expect(cells.length).toBe(3)
  })

  test('a criterion cell embedding a regex union (`a\\|b`) does not inflate the column count', () => {
    const line = '| API-X-001 | matches `foo\\|bar` pattern | ✅ |'
    const cells = splitMarkdownTableCells(line).filter((c) => c.trim().length > 0)
    expect(cells.length).toBe(3)
  })
})

// ─── getIndexReexportedBaseNames ──────────────────────────────────
//
// The name-mirroring orphan check must skip files a directory's `index.ts`
// deliberately omits (derived-helpers like `anti-spam-defaults.ts`), but keep
// checking re-exported files (`availability.ts`).

describe('getIndexReexportedBaseNames', () => {
  const formsDir = join(process.cwd(), 'src/domain/models/app/forms')

  test('includes re-exported sub-schemas (`availability`)', async () => {
    const names = await getIndexReexportedBaseNames(formsDir)
    expect(names?.has('availability')).toBe(true)
  })

  test('excludes derived-helper files not re-exported (`anti-spam-defaults`)', async () => {
    const names = await getIndexReexportedBaseNames(formsDir)
    expect(names?.has('anti-spam-defaults')).toBe(false)
  })

  test('returns undefined for a directory with no index.ts', async () => {
    const names = await getIndexReexportedBaseNames(join(process.cwd(), 'scripts'))
    expect(names).toBeUndefined()
  })
})

// ─── plannedFeatureHasOwnedSpecs ──────────────────────────────────
//
// The FEATURES.md "Planned → Specified" check must not flag a Planned US that
// merely SHARES a namespace with sibling specs it does not own (e.g.
// `US-ADMIN-DASHBOARD-EDITOR-ISLANDS` against the sibling `EDITOR` US's
// `ADMIN-DASHBOARD-EDITOR-001`). It uses longest-prefix ownership: a spec is
// owned iff it equals the US `fullPrefix` exactly or starts with `fullPrefix-`
// (a `-` segment boundary).

describe('plannedFeatureHasOwnedSpecs', () => {
  test('flags a Planned US that genuinely owns its own specs (`…-FOO-001`)', () => {
    const specs = new Set(['ADMIN-DASHBOARD-FOO-001', 'ADMIN-DASHBOARD-FOO-REGRESSION'])
    expect(plannedFeatureHasOwnedSpecs('US-ADMIN-DASHBOARD-FOO', specs)).toBe(true)
  })

  test('flags a Planned US whose only spec is the exact prefix as a REGRESSION id', () => {
    // `ADMIN-DASHBOARD-FOO-REGRESSION` starts with `ADMIN-DASHBOARD-FOO-`.
    const specs = new Set(['ADMIN-DASHBOARD-FOO-REGRESSION'])
    expect(plannedFeatureHasOwnedSpecs('US-ADMIN-DASHBOARD-FOO', specs)).toBe(true)
  })

  test('does NOT flag a Planned US that shares a namespace with a longer-named sibling spec', () => {
    // `US-…-EDITOR-ISLANDS` owns nothing; the sibling `EDITOR` US's specs and the
    // `EDITOR-SPLIT` specs both share the `…-EDITOR` namespace but are NOT owned.
    const specs = new Set([
      'ADMIN-DASHBOARD-EDITOR-001',
      'ADMIN-DASHBOARD-EDITOR-002',
      'ADMIN-DASHBOARD-EDITOR-SPLIT-001',
      'ADMIN-DASHBOARD-EDITOR-REGRESSION',
    ])
    expect(plannedFeatureHasOwnedSpecs('US-ADMIN-DASHBOARD-EDITOR-ISLANDS', specs)).toBe(false)
  })

  test('does NOT flag a Planned US via a bare `startsWith` across a segment boundary (`COMPONENT` vs `COMPONENTS`)', () => {
    // `US-…-COMPONENT-SPLIT-PANE` must not be flagged by `…-COMPONENTS-001`
    // (the legacy shrink-to-`…-COMPONENT` + unbounded startsWith false positive).
    const specs = new Set(['ADMIN-DASHBOARD-COMPONENTS-001', 'ADMIN-DASHBOARD-COMPONENTS-002'])
    expect(plannedFeatureHasOwnedSpecs('US-ADMIN-DASHBOARD-COMPONENT-SPLIT-PANE', specs)).toBe(
      false
    )
  })

  test('does NOT flag a Planned US that owns nothing even though unrelated siblings in its top namespace have specs', () => {
    // Legacy shrank `…-TIER-B-CRUD` all the way to `ADMIN-DASHBOARD` and matched
    // the unrelated `ADMIN-DASHBOARD-PUBLISH-001`. Strict ownership rejects that.
    const specs = new Set(['ADMIN-DASHBOARD-PUBLISH-001', 'ADMIN-DASHBOARD-TABLES-001'])
    expect(plannedFeatureHasOwnedSpecs('US-ADMIN-DASHBOARD-TIER-B-CRUD', specs)).toBe(false)
  })

  test('does NOT flag when the spec set is empty', () => {
    expect(plannedFeatureHasOwnedSpecs('US-ADMIN-DASHBOARD-FOO', new Set())).toBe(false)
  })

  test('treats an exact-prefix spec id (no trailing segment) as owned', () => {
    // Defensive: a spec id equal to the full prefix counts as owned.
    const specs = new Set(['ADMIN-DASHBOARD-FOO'])
    expect(plannedFeatureHasOwnedSpecs('US-ADMIN-DASHBOARD-FOO', specs)).toBe(true)
  })
})

describe('parseFeaturesStatusRow', () => {
  test('parses the 4-column shape', () => {
    expect(
      parseFeaturesStatusRow(
        '| Formula fields | Computed columns | 2 | Covered (US-TABLES-FORMULA) |'
      )
    ).toEqual({
      feature: 'Formula fields',
      status: 'Covered',
      usId: 'US-TABLES-FORMULA',
    })
  })

  test('parses the 6-column shape, consuming the Priority column', () => {
    // The `(?:…)?` priority group was GREEDY, so the 6-column reading wins where
    // both readings are available. `4` is the priority, not the status cell.
    expect(
      parseFeaturesStatusRow(
        '| Kanban board | Drag-and-drop | 2 | 4 | Specified (US-PAGES-KANBAN) | 0/10 |'
      )
    ).toEqual({ feature: 'Kanban board', status: 'Specified', usId: 'US-PAGES-KANBAN' })
  })

  test('parses a Planned row carrying no US id', () => {
    expect(parseFeaturesStatusRow('| Webhooks | Outbound events | 3 | Planned |')).toEqual({
      feature: 'Webhooks',
      status: 'Planned',
      usId: '',
    })
  })

  test('rejects a status cell holding some other word', () => {
    expect(parseFeaturesStatusRow('| Webhooks | Outbound events | 3 | Shipped (US-X) |')).toBeNull()
  })

  test('rejects a status cell carrying trailing prose after the US id', () => {
    expect(
      parseFeaturesStatusRow('| Webhooks | Outbound events | 3 | Covered (US-X) — see below |')
    ).toBeNull()
  })

  test('rejects a phase cell that is not a single digit', () => {
    expect(
      parseFeaturesStatusRow('| Webhooks | Outbound events | 12 | Covered (US-X) |')
    ).toBeNull()
    expect(
      parseFeaturesStatusRow('| Webhooks | Outbound events | n/a | Covered (US-X) |')
    ).toBeNull()
  })

  test('rejects an empty Feature or Description cell (`[^|]+?` demanded one char)', () => {
    expect(parseFeaturesStatusRow('|| Outbound events | 3 | Covered (US-X) |')).toBeNull()
    expect(parseFeaturesStatusRow('| Webhooks || 3 | Covered (US-X) |')).toBeNull()
  })

  test('slides past extra leading columns, as the unanchored regex did', () => {
    // The window lands where the next-but-two cell is a lone digit: Feature=`b`,
    // Description=`c`, Phase=`2`, Status=`Covered (US-X)`. Verified against the
    // regex this replaced, which reported the same Feature.
    expect(parseFeaturesStatusRow('| grp | a | b | c | 2 | Covered (US-X) |')).toEqual({
      feature: 'b',
      status: 'Covered',
      usId: 'US-X',
    })
  })

  test('needs a CLOSING pipe after the status cell', () => {
    expect(parseFeaturesStatusRow('| Webhooks | Outbound events | 3 | Covered (US-X)')).toBeNull()
  })

  test('returns null for a whitespace-padded spacer row', () => {
    // The shape at docs/user-stories/FEATURES.md:177 — every cell blank padding.
    expect(
      parseFeaturesStatusRow(`|${' '.repeat(1185)}|${' '.repeat(157)}|${' '.repeat(75)}|`)
    ).toBeNull()
  })

  test('REGRESSION: a 2,000-char non-matching row parses in under a second, not in seconds', () => {
    // The regex this replaced backtracked ~O(cell_width^5) on exactly this shape:
    // 13.5 s at a 409-char line, and never finishing on the real 1,539-char row at
    // FEATURES.md:177 — which is what made `bun run progress` take 40-80 minutes.
    // A linear parser does the same work in microseconds; the budget is deliberately
    // loose so the canary reports a return of BACKTRACKING, not ordinary jitter.
    const wide = `|${' '.repeat(666)}|${' '.repeat(666)}|${' '.repeat(666)}|`
    expect(wide.length).toBeGreaterThan(2000)
    const started = Bun.nanoseconds()
    expect(parseFeaturesStatusRow(wide)).toBeNull()
    // A separation budget: the backtracking shape costs SECONDS at this width
    // and the linear parser microseconds, so one second tells them apart on a
    // loaded machine without measuring the machine.
    expect((Bun.nanoseconds() - started) / 1e6).toBeLessThan(1000)
  })
})

// ─── classifyStoryBySpecState ─────────────────────────────────────
//
// A story whose specs exist as `.fixme()` is 🟡 "Specified, Not Implemented",
// never 🔴 "Needs Specification". The classifier must key on whether the linked
// AC spec IDs exist in passingSpecIds / fixmeSpecIds, independent of the
// checkbox.

describe('classifyStoryBySpecState', () => {
  test('AC spec IDs all .fixme() → specified-not-implemented (🟡, NOT 🔴)', () => {
    const fixme = new Set(['ADMIN-DASHBOARD-OVERVIEW-001', 'ADMIN-DASHBOARD-OVERVIEW-002'])
    const passing = new Set<string>()
    expect(
      classifyStoryBySpecState(
        ['ADMIN-DASHBOARD-OVERVIEW-001', 'ADMIN-DASHBOARD-OVERVIEW-002'],
        fixme,
        passing
      )
    ).toBe('specified-not-implemented')
  })

  test('AC spec IDs all passing → specified-and-implemented (🟢)', () => {
    const fixme = new Set<string>()
    const passing = new Set(['API-AUTH-SIGN-UP-001', 'API-AUTH-SIGN-IN-001'])
    expect(
      classifyStoryBySpecState(['API-AUTH-SIGN-UP-001', 'API-AUTH-SIGN-IN-001'], fixme, passing)
    ).toBe('specified-and-implemented')
  })

  test('no AC spec IDs at all → needs-specification (🔴)', () => {
    expect(classifyStoryBySpecState([], new Set(), new Set())).toBe('needs-specification')
  })

  test('AC spec IDs not found in codebase → needs-specification (🔴)', () => {
    const fixme = new Set(['SOME-OTHER-SPEC-001'])
    const passing = new Set(['UNRELATED-SPEC-001'])
    expect(classifyStoryBySpecState(['API-GHOST-FEATURE-001'], fixme, passing)).toBe(
      'needs-specification'
    )
  })

  test('mixed passing + fixme → specified-not-implemented (🟡, ≥1 fixme blocks 🟢)', () => {
    const fixme = new Set(['API-X-002'])
    const passing = new Set(['API-X-001'])
    expect(classifyStoryBySpecState(['API-X-001', 'API-X-002'], fixme, passing)).toBe(
      'specified-not-implemented'
    )
  })

  test('found specs decide even when some linked IDs are absent (1 passing + 1 ghost → 🟢)', () => {
    // The ghost ID is ignored; the only spec that exists is passing.
    const fixme = new Set<string>()
    const passing = new Set(['API-Y-001'])
    expect(classifyStoryBySpecState(['API-Y-001', 'API-Y-GHOST-999'], fixme, passing)).toBe(
      'specified-and-implemented'
    )
  })

  test('classification is checkbox-independent (caller passes ALL AC spec IDs regardless of status)', () => {
    // The function only sees spec IDs, never the markdown checkbox. A story whose
    // AC checkbox reads `[ ]` but whose spec is `.fixme()` must still be 🟡.
    const fixme = new Set(['ADMIN-DASHBOARD-CONFIG-EDITOR-001'])
    const passing = new Set<string>()
    expect(classifyStoryBySpecState(['ADMIN-DASHBOARD-CONFIG-EDITOR-001'], fixme, passing)).toBe(
      'specified-not-implemented'
    )
  })
})

// ─── Schema-coverage mirror canonicalization ──────────────────────
//
// `JSONSchema.make(AppSchema)` enumerates the SAME logical field at many
// structurally-identical MIRROR positions:
//   1. recursive `children.*` self-mirror (a container's `children` re-contains
//      the whole component union),
//   2. the `pages.components.*` mirror (`pages[].components[]` re-embeds the
//      component union), and
//   3. union-branch prefix merges (a branch field like `onSuccess.status`
//      surfaces under every action-bearing nesting). Counting each raw dot-path
//      once would report a single undocumented field "missing YAML" dozens of
//      times, so coverage is keyed on the terminal-node structural FINGERPRINT
//      and mirror positions are deduplicated. These tests lock BOTH directions:
//      mirrors collapse to one unit, and a genuinely-distinct field is still
//      counted (teeth).

/** Build a minimal partial-coverage entry (only path + domain matter for dedup). */
const coverageEntry = (path: string, topLevelDomain: string): PropertyCoverageEntry => ({
  path,
  topLevelDomain,
  isLeaf: false,
  isRecord: false,
  hasYamlExample: false,
  hasAcCoverage: true,
  hasSchemaRef: true,
  coverageLevel: 'partial',
})

describe('buildImmediateChildrenMap', () => {
  test('captures only IMMEDIATE children (not grandchildren)', () => {
    const map = buildImmediateChildrenMap(['a', 'a.b', 'a.b.c', 'a.d'])
    expect([...(map.get('a') ?? [])].sort()).toEqual(['b', 'd'])
    expect([...(map.get('a.b') ?? [])].sort()).toEqual(['c'])
    expect(map.get('a.b.c')).toBeUndefined() // leaf → no children
  })
})

describe('computeSchemaPathFingerprint', () => {
  // A synthetic universe: the same `status` field ({message,target}) reached via
  // four mirror positions, plus a distinct `emptyState` field ({name,role,title}).
  const universe = [
    'components.onSuccess',
    'components.onSuccess.status',
    'components.onSuccess.status.message',
    'components.onSuccess.status.target',
    'components.children.onSuccess.status',
    'components.children.onSuccess.status.message',
    'components.children.onSuccess.status.target',
    'components.action.onSuccess.status',
    'components.action.onSuccess.status.message',
    'components.action.onSuccess.status.target',
    'pages.components.onSuccess.status',
    'pages.components.onSuccess.status.message',
    'pages.components.onSuccess.status.target',
    'components.emptyState',
    'components.emptyState.name',
    'components.emptyState.role',
    'components.emptyState.title',
  ]
  const kids = buildImmediateChildrenMap(universe)

  test('mirror positions of the same field share ONE fingerprint', () => {
    const mirrors = [
      'components.onSuccess.status', // union root (mechanism 3)
      'components.children.onSuccess.status', // children self-mirror (mechanism 1)
      'components.action.onSuccess.status', // union-branch nesting (mechanism 3)
      'pages.components.onSuccess.status', // pages mirror (mechanism 2)
    ].map((p) => computeSchemaPathFingerprint(p, kids))
    expect(new Set(mirrors).size).toBe(1)
    expect(mirrors[0]).toBe('status::{message,target}')
  })

  test('a structurally-distinct field has a DISTINCT fingerprint (teeth)', () => {
    expect(computeSchemaPathFingerprint('components.emptyState', kids)).toBe(
      'emptyState::{name,role,title}'
    )
    expect(computeSchemaPathFingerprint('components.emptyState', kids)).not.toBe(
      computeSchemaPathFingerprint('components.onSuccess.status', kids)
    )
  })

  test('same field name but different immediate shape → different fingerprint', () => {
    const a = buildImmediateChildrenMap(['x.status', 'x.status.message', 'x.status.target'])
    const b = buildImmediateChildrenMap(['y.status', 'y.status.code'])
    expect(computeSchemaPathFingerprint('x.status', a)).not.toBe(
      computeSchemaPathFingerprint('y.status', b)
    )
  })

  // ── The `$ref` identity half (mechanism 4) ────────────────────────────────
  //
  // `design.components` is a closed Struct over the 85 engine component types,
  // every key holding `Schema.optional(ComponentStyleSchema)`. The last-segment
  // key cannot see that: `button`, `dialog` and `table` are three different
  // segments, so ONE shape read as N undocumented fields, each demanding its own
  // YAML example.
  describe('same-$ref siblings', () => {
    const siblings = ['button', 'dialog', 'table'] as const
    const universe = siblings.flatMap((key) => [
      `design.components.${key}`,
      `design.components.${key}.parts`,
      `design.components.${key}.replace`,
    ])
    const kids = buildImmediateChildrenMap(universe)
    const refTargets = new Map<string, string>(
      siblings.map((key) => [`design.components.${key}`, 'ComponentStyle'])
    )

    test('differently-named siblings holding ONE $def share a fingerprint', () => {
      const prints = siblings.map((key) =>
        computeSchemaPathFingerprint(`design.components.${key}`, kids, refTargets)
      )
      expect(new Set(prints).size).toBe(1)
      expect(prints[0]).toBe('#ComponentStyle::{parts,replace}')
    })

    test('without the $ref map they stay distinct — this is the defect being fixed', () => {
      const prints = siblings.map((key) =>
        computeSchemaPathFingerprint(`design.components.${key}`, kids)
      )
      expect(new Set(prints).size).toBe(3)
    })

    test('a DIFFERENT $def does not collapse into the group (teeth)', () => {
      const withOther = new Map<string, string>([...refTargets, ['design.logo', 'LogoStyle']])
      const other = buildImmediateChildrenMap([
        'design.logo',
        'design.logo.parts',
        'design.logo.replace',
      ])
      expect(computeSchemaPathFingerprint('design.logo', other, withOther)).not.toBe(
        computeSchemaPathFingerprint('design.components.button', kids, withOther)
      )
    })

    test('a path with no $ref keeps the last-segment identity (no behaviour change)', () => {
      expect(computeSchemaPathFingerprint('design.components.button', kids, new Map())).toBe(
        'button::{parts,replace}'
      )
    })

    test('N same-$def siblings collapse to ONE coverage unit', () => {
      const many = Array.from({ length: 85 }, (_, i) => `type${i}`)
      const manyUniverse = many.flatMap((key) => [
        `design.components.${key}`,
        `design.components.${key}.parts`,
        `design.components.${key}.replace`,
      ])
      const manyKids = buildImmediateChildrenMap(manyUniverse)
      const manyRefs = new Map<string, string>(
        many.map((key) => [`design.components.${key}`, 'ComponentStyle'])
      )
      const deduped = dedupeCoverageEntriesByFingerprint(
        many.map((key) => coverageEntry(`design.components.${key}`, 'design')),
        (p) => computeSchemaPathFingerprint(p, manyKids, manyRefs)
      )
      expect(deduped).toHaveLength(1)
    })
  })
})

const classesOf = (paths: readonly string[], keys: Record<string, readonly string[]>) =>
  buildCoverageEquivalenceClasses(paths, (p) => keys[p] ?? [])

/** The classes as sorted path groups, so a test can assert the partition itself. */
const partitionOf = (map: ReadonlyMap<string, string>): string[][] => {
  const groups = new Map<string, string[]>()
  for (const [path, rep] of map) {
    const list = groups.get(rep) ?? []
    list.push(path)
    groups.set(rep, list)
  }
  return [...groups.values()]
    .map((g) => g.sort())
    .sort((a, b) => (a[0] ?? '').localeCompare(b[0] ?? ''))
}

describe('buildCoverageEquivalenceClasses', () => {
  test('joins paths that agree on ANY key', () => {
    const map = classesOf(['a', 'b', 'c'], { a: ['k1'], b: ['k1'], c: ['k2'] })
    expect(partitionOf(map)).toEqual([['a', 'b'], ['c']])
  })

  test('joins TRANSITIVELY through a shared intermediary', () => {
    // `a` and `c` share no key; `b` bridges them. This is the shape that keeps
    // the `$ref` key from splitting a group the fingerprint key merges.
    const map = classesOf(['a', 'b', 'c'], { a: ['ref-x'], b: ['ref-x', 'fp-1'], c: ['fp-1'] })
    expect(partitionOf(map)).toEqual([['a', 'b', 'c']])
  })

  test('NEVER splits a group that one key already merged (the load-bearing property)', () => {
    // The real shape: two paths share a structural fingerprint but carry the
    // generator's numbered duplicate defs (`ViewFilterNode` / `ViewFilterNode_4`).
    const map = classesOf(['tables.fields.filters', 'tables.views.filters'], {
      'tables.fields.filters': ['#ViewFilterNode::{and}', 'filters::{and}'],
      'tables.views.filters': ['#ViewFilterNode_4::{and}', 'filters::{and}'],
    })
    expect(partitionOf(map)).toEqual([['tables.fields.filters', 'tables.views.filters']])
  })

  test('collapses N same-$ref siblings whose segments all differ', () => {
    const siblings = Array.from({ length: 85 }, (_, i) => `design.components.type${i}`)
    const map = classesOf(
      siblings,
      Object.fromEntries(
        siblings.map((p) => [p, ['#ComponentStyle::{parts}', `${p.split('.').at(-1)}::{parts}`]])
      )
    )
    expect(partitionOf(map)).toHaveLength(1)
  })

  test('leaves unrelated paths in their own classes (teeth)', () => {
    const map = classesOf(['a', 'b'], { a: ['k1'], b: ['k2'] })
    expect(partitionOf(map)).toEqual([['a'], ['b']])
  })

  test('a path with no keys is its own class', () => {
    const map = classesOf(['a', 'b'], { b: ['k'] })
    expect(new Set(map.values()).size).toBe(2)
  })
})

describe('dedupeCoverageEntriesByFingerprint', () => {
  const universe = [
    'components.onSuccess.status',
    'components.onSuccess.status.message',
    'components.onSuccess.status.target',
    'components.children.onSuccess.status',
    'components.children.onSuccess.status.message',
    'components.children.onSuccess.status.target',
    'components.action.onSuccess.status',
    'components.action.onSuccess.status.message',
    'components.action.onSuccess.status.target',
    'pages.components.onSuccess.status',
    'pages.components.onSuccess.status.message',
    'pages.components.onSuccess.status.target',
    'components.emptyState',
    'components.emptyState.name',
    'components.emptyState.role',
    'components.emptyState.title',
    // pages.components.emptyState is a FULL mirror — identical child shape.
    'pages.components.emptyState',
    'pages.components.emptyState.name',
    'pages.components.emptyState.role',
    'pages.components.emptyState.title',
    'tables.export.status',
    'tables.export.status.message',
    'tables.export.status.target',
  ]
  const kids = buildImmediateChildrenMap(universe)
  const fingerprintOf = (p: string) => computeSchemaPathFingerprint(p, kids)

  test('collapses all mirror positions of one field to a single entry (shortest rep)', () => {
    const entries = [
      coverageEntry('components.onSuccess.status', 'components'),
      coverageEntry('components.children.onSuccess.status', 'components'),
      coverageEntry('components.action.onSuccess.status', 'components'),
      coverageEntry('pages.components.onSuccess.status', 'pages'),
    ]
    const deduped = dedupeCoverageEntriesByFingerprint(entries, fingerprintOf)
    expect(deduped).toHaveLength(1)
    // Shortest (3-segment) path wins as the canonical representative.
    expect(deduped[0]?.path).toBe('components.onSuccess.status')
  })

  test('folds the pages.components.* mirror into the components domain (mechanism 2)', () => {
    // Field undocumented in BOTH domains warns ONCE, not once per domain.
    const deduped = dedupeCoverageEntriesByFingerprint(
      [
        coverageEntry('components.emptyState', 'components'),
        coverageEntry('pages.components.emptyState', 'pages'),
      ],
      fingerprintOf
    )
    expect(deduped).toHaveLength(1)
    expect(deduped[0]?.path).toBe('components.emptyState')
  })

  test('does NOT collapse a structurally-distinct field (teeth)', () => {
    const deduped = dedupeCoverageEntriesByFingerprint(
      [
        coverageEntry('components.onSuccess.status', 'components'),
        coverageEntry('components.emptyState', 'components'),
      ],
      fingerprintOf
    )
    expect(deduped).toHaveLength(2)
  })

  test('does NOT collapse the same shape across UNRELATED domains (teeth)', () => {
    // `tables.export.status` and `components.onSuccess.status` share a fingerprint
    // but live in unrelated top-level domains — the cross-domain fold is limited
    // to pages.components↔components, so both are still counted.
    const deduped = dedupeCoverageEntriesByFingerprint(
      [
        coverageEntry('components.onSuccess.status', 'components'),
        coverageEntry('tables.export.status', 'tables'),
      ],
      fingerprintOf
    )
    expect(deduped).toHaveLength(2)
    expect(deduped.map((e) => e.path).sort()).toEqual([
      'components.onSuccess.status',
      'tables.export.status',
    ])
  })

  test('a non-component pages field keeps its own pages domain (no over-folding)', () => {
    // Only `pages.components.*` folds into components; other pages.* fields do not.
    const pagesTitleUniverse = buildImmediateChildrenMap([
      'pages.title',
      'pages.title.text',
      'components.title',
      'components.title.text',
    ])
    const deduped = dedupeCoverageEntriesByFingerprint(
      [coverageEntry('pages.title', 'pages'), coverageEntry('components.title', 'components')],
      (p) => computeSchemaPathFingerprint(p, pagesTitleUniverse)
    )
    expect(deduped).toHaveLength(2)
  })
})

// ─── buildStructuralPathsSet: the O(n) replacement for an O(n^2) self-join ──
//
// A self-join over the paths AppSchema derives — `allPathsArray.filter((p) =>
// allPathsArray.some((o) => o.startsWith(`${p}.`)))` — is O(n^2) and costs
// seconds.
//
// `buildStructuralPathsSet` is an ancestor-prefix intersection. These tests
// pin the two halves that make that substitution legitimate: the SEMANTICS on
// a synthetic set small enough to verify by eye, and the EQUIVALENCE against
// the self-join on the real schema — the only comparison that can catch a
// future edit silently changing which paths count as structural.
describe('buildStructuralPathsSet', () => {
  test('keeps exactly the paths that are a dot-aligned proper prefix of another', () => {
    const structural = buildStructuralPathsSet([
      'tables',
      'tables.fields',
      'tables.fields.name',
      'pages',
      'standalone',
    ])
    expect([...structural].sort()).toEqual(['tables', 'tables.fields'])
  })

  test('a shared textual prefix that is NOT dot-aligned is not a parent', () => {
    // Teeth: a substring test would call `table` the parent of `tables`.
    expect([...buildStructuralPathsSet(['table', 'tables'])]).toEqual([])
  })

  test('an ancestor absent from the input is not invented', () => {
    // Only members of the input may be returned, even though `a` is an
    // ancestor prefix of `a.b.c`.
    expect([...buildStructuralPathsSet(['a.b.c', 'a.b'])]).toEqual(['a.b'])
  })

  // TWO references, neither of them the production algorithm, because the
  // literal O(n^2) self-join fits in no honest timeout. Component SLOTS (a
  // single-component slot re-expands the whole component union beneath it, and
  // list slots do the same per slot) take the real schema past 60k paths, and a
  // limit raised to match would be a quadratic that grows with every slot the
  // schema gains.
  //
  // 1. The FULL set is compared against a sorted-prefix join: sort the paths,
  //    and `p` is structural iff the first path >= `${p}.` starts with
  //    `${p}.` (every path with that prefix is contiguous in sorted order).
  //    That is O(n log n) and shares nothing with the ancestor-split the
  //    production code uses, so it is an independent second implementation of
  //    the same predicate — what the equivalence check needs.
  // 2. The ORIGINAL self-join predicate, verbatim, runs on a deterministic
  //    strided sample of the real paths, so the predicate the gate was defined
  //    by is still executed against real data rather than only paraphrased.
  //    The sample is asserted to hold both structural and leaf paths, so a
  //    sample that drifts to one class cannot pass vacuously.
  //
  // `extractValidPaths` on the real schema alone takes ~2 s idle, and both
  // references together add well under a second; the shared real-tree budget
  // is the hang catcher, not a measurement of that.
  test(
    'agrees with the original self-join on the REAL AppSchema',
    async () => {
      const { generateAppJsonSchema } = await import('../../src/domain/models/app/app-json-schema')
      const paths = [...extractValidPaths(generateAppJsonSchema() as Record<string, unknown>).paths]
      // Guard against a vacuous pass if the schema ever derives nothing.
      expect(paths.length).toBeGreaterThan(1000)
      const production = buildStructuralPathsSet(paths)

      // Reference 1: sorted-prefix join over the full set.
      const sorted = [...paths].sort()
      const firstAtOrAfter = (needle: string): string | undefined => {
        let lo = 0
        let hi = sorted.length
        while (lo < hi) {
          const mid = (lo + hi) >>> 1
          if ((sorted[mid] as string) < needle) lo = mid + 1
          else hi = mid
        }
        return sorted[lo]
      }
      const sortedJoin = paths.filter((p) => firstAtOrAfter(`${p}.`)?.startsWith(`${p}.`) === true)
      expect([...production].sort()).toEqual([...new Set(sortedJoin)].sort())

      // Reference 2: the original self-join predicate on a deterministic sample.
      const stride = Math.max(1, Math.floor(sorted.length / 400))
      const sample = sorted.filter((_, i) => i % stride === 0)
      const selfJoin = sample.filter((p) => paths.some((o) => o.startsWith(`${p}.`)))
      expect(selfJoin.length).toBeGreaterThan(0)
      expect(selfJoin.length).toBeLessThan(sample.length)
      expect(sample.filter((p) => production.has(p))).toEqual(selfJoin)
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )
})

// ─── Property coverage: camelCase property ↔ kebab-case directory ──
//
// The AC and schema-reference dimensions are keyed PER
// DOMAIN, and the two sides of that comparison are spelled differently. A
// coverage entry's domain is the first segment of an AppSchema DOT-PATH, so it
// is camelCase (`systemSources`); a story's schema reference names the
// DIRECTORY, which is kebab-case by the layout law (`system-sources`, declared
// in `DOMAIN_PROPERTY_SLUGS`). Comparing them raw would make every
// multi-word property unmatchable: `systemSources` would read "missing: acceptance
// criteria, schema reference" while `data-binding.md` carries BOTH, a false
// warning that no amount of documentation could clear.
//
// These tests use the REAL AppSchema (the function derives it itself), so they
// keep their teeth as the schema grows: they assert the two dimensions the fix
// governs, and deliberately say nothing about the YAML dimension, which a
// synthetic file set cannot supply.
/**
 * A minimal story file whose header names `schemaRef` and whose single story
 * carries a spec ID — the two things the AC and ref dimensions read.
 */
const storyFileNaming = (schemaRef: string): UserStoryFileValidation => ({
  path: 'docs/user-stories/as-developer/fixture.md',
  relativePath: 'as-developer/fixture.md',
  hasH1: true,
  hasFeatureArea: true,
  rawContent: `# Fixture\n\n> **Schema**: \`${schemaRef}\`\n`,
  issues: [],
  stories: [
    {
      id: 'US-FIXTURE-001',
      title: 'Fixture story',
      lineNumber: 1,
      hasAsA: true,
      hasIWantTo: true,
      hasSoThat: true,
      hasAcceptanceCriteria: true,
      hasImplementationReferences: true,
      specIds: ['APP-FIXTURE-001'],
      deferredSpecIds: [],
      schemaRefs: [schemaRef],
      specFileRefs: [],
    },
  ],
})

/** What the coverage pass says is missing for `systemSources`, if anything. */
const missingForSystemSources = (files: readonly UserStoryFileValidation[]): string => {
  const issue = validatePropertyUsCoverage(files).find((i) => i.message.includes('"systemSources"'))
  return issue?.message ?? ''
}

describe('validatePropertyUsCoverage — camelCase property ↔ kebab-case directory', () => {
  test('a camelCase property whose story references its kebab directory is covered', () => {
    const missing = missingForSystemSources([
      storyFileNaming('src/domain/models/app/system-sources/index.ts'),
    ])
    // The kebab directory reference must satisfy BOTH domain-keyed dimensions.
    expect(missing).not.toContain('acceptance criteria')
    expect(missing).not.toContain('schema reference')
  })

  test('a camelCase property with no story reference still warns on both dimensions', () => {
    // Teeth: an unrelated domain's reference must not launder coverage onto
    // `systemSources`, or the test above would pass on a broken normalizer too.
    const missing = missingForSystemSources([
      storyFileNaming('src/domain/models/app/tables/index.ts'),
    ])
    expect(missing).toContain('acceptance criteria')
    expect(missing).toContain('schema reference')
  })
})

// ─── Orphaned spec IDs: escaped-pipe AC criteria ──────────────────
//
// Build a SpecTest structurally (types are not exported). `tag`/`domain` are
// set to null so the object-literal is assignable to the union field types;
// the orphan check keys off `id`, not `tag`.
const specTest = (id: string, lineNumber: number) => ({
  id,
  name: `${id}: fixture spec`,
  tag: null,
  domain: null,
  hasGiven: true,
  hasWhen: true,
  hasThen: true,
  lineNumber,
  isFixme: false,
  rawContent: '',
})

const specFile = (tests: ReturnType<typeof specTest>[]) => ({
  path: 'specs/fixture/fixture.spec.ts',
  relativePath: 'fixture/fixture.spec.ts',
  feature: 'fixture',
  tests,
  issues: [],
  metadata: {
    hasDescribe: true,
    describeLabel: 'fixture',
    totalTests: tests.length,
    specTests: tests.length,
    regressionTests: 0,
    fixmeTests: 0,
    passingTests: tests.length,
  },
})

// The Criterion and Status cells of an acceptance-criteria row are matched with
// `(?:\\\||[^|])`, because a criterion may hold a markdown-escaped pipe `\|` (the
// standard way to write a literal `|` in a table cell, e.g. a page title
// "Changelog \| Sovrium"). A bare `[^|]+` would end the cell there and drop the
// row, and its spec would be flagged "not linked to any user story".
describe('detectOrphanedSpecIds — escaped-pipe AC criteria', () => {
  // Fixture US markdown with a two-row AC table: one criterion containing an
  // escaped pipe `\|`, one plain sibling. `\\|` in this template literal is the
  // two literal characters backslash + pipe, i.e. markdown-escaped `\|`.
  const fixtureMarkdown = `## US-FIXTURE-ESCAPED-PIPE-001: Escaped-pipe AC fixture

**Story**: As a maintainer, I want escaped pipes in AC criteria to parse.

**Status**: \`[x]\`

### Acceptance Criteria

| Spec ID                 | Criterion                                                   | Status |
| ----------------------- | ---------------------------------------------------------- | ------ |
| APP-FIXTURE-ESCAPED-001 | The title reads "Changelog \\| Sovrium" localized per locale | ✅     |
| APP-FIXTURE-PLAIN-002   | A plain criterion with no pipe character                   | ✅     |

### Implementation References

- **E2E Spec**: \`specs/fixture/fixture.spec.ts\`
`

  test('a story outside a persona folder is in the same domain wherever the checkout is', () => {
    const path = 'docs/user-stories/template-apps/fixture/stories/fixture.md'
    for (const file of [path, `/home/someone/sovrium/${path}`, `/srv/${path}`])
      expect(parseUserStoryFile(fixtureMarkdown, file)[0]?.domain).toBe('templates')
  })

  test('the escaped-pipe criterion still parses into an acceptance criterion', () => {
    const stories = parseUserStoryFile(
      fixtureMarkdown,
      'docs/user-stories/as-developer/fixture/fixture.md'
    )
    const parsedSpecIds = stories.flatMap((s) => s.acceptanceCriteria.map((ac) => ac.specTestId))
    // Both the escaped-pipe row and its plain sibling are extracted.
    expect(parsedSpecIds).toContain('APP-FIXTURE-ESCAPED-001')
    expect(parsedSpecIds).toContain('APP-FIXTURE-PLAIN-002')
  })

  test('a spec linked via an escaped-pipe AC row is NOT reported as orphaned', () => {
    const stories = parseUserStoryFile(
      fixtureMarkdown,
      'docs/user-stories/as-developer/fixture/fixture.md'
    )
    const byDomain = new Map([[stories[0]!.domain, stories]])
    const userStoryMetrics = {
      totalStories: stories.length,
      totalCriteria: stories.reduce((n, s) => n + s.acceptanceCriteria.length, 0),
      storiesToSpecify: [],
      storiesToSpecifyPercent: 0,
      storiesSpecifiedNotImplemented: [],
      storiesSpecifiedNotImplementedPercent: 0,
      storiesSpecifiedAndImplemented: [],
      storiesSpecifiedAndImplementedPercent: 0,
      byDomain,
    }

    // Two linked specs (escaped-pipe + plain) plus one genuinely-unlinked spec
    // (APP-FIXTURE-ORPHAN-999) with no AC row anywhere — the negative control.
    const files = [
      specFile([
        specTest('APP-FIXTURE-ESCAPED-001', 10),
        specTest('APP-FIXTURE-PLAIN-002', 20),
        specTest('APP-FIXTURE-ORPHAN-999', 30),
      ]),
    ]

    const orphanedIds = detectOrphanedSpecIds(files, userStoryMetrics).map((o) => o.specId)

    // The escaped-pipe-linked spec (and its plain sibling) must NOT be orphaned…
    expect(orphanedIds).not.toContain('APP-FIXTURE-ESCAPED-001')
    expect(orphanedIds).not.toContain('APP-FIXTURE-PLAIN-002')
    // …while the genuinely-unlinked control spec still IS (detector is not vacuous).
    expect(orphanedIds).toContain('APP-FIXTURE-ORPHAN-999')
  })
})

// =============================================================================
// Criterion ↔ Test-Title Reconciliation (D1)
// =============================================================================

describe('extractHttpStatusCodes', () => {
  test('extracts a plain status code', () => {
    expect([...extractHttpStatusCodes('Returns 403 when user lacks permission')]).toEqual(['403'])
  })

  test('extracts several codes', () => {
    const codes = extractHttpStatusCodes('Returns 200 OK or 404 Not Found')
    expect([...codes].sort()).toEqual(['200', '404'])
  })

  test('ignores 3-digit numbers that are not HTTP statuses', () => {
    expect([...extractHttpStatusCodes('retries after 250 and 137 attempts')]).toEqual([])
  })

  test('ignores an HTTP-looking number used as a QUANTITY', () => {
    // The false positive this guard exists for: "200 records" is not a status,
    // and without it "returns 200 records" vs "returns 500 records" would be a
    // hard build failure.
    expect([...extractHttpStatusCodes('returns 200 records in the response')]).toEqual([])
    expect([...extractHttpStatusCodes('caps the page at 500 rows')]).toEqual([])
    expect([...extractHttpStatusCodes('completes within 500 ms')]).toEqual([])
  })

  test('still extracts a real status adjacent to a quantity elsewhere', () => {
    expect([...extractHttpStatusCodes('returns 404 for a page of 200 records')]).toEqual(['404'])
  })

  test('does NOT map named statuses to codes (measured false-positive source)', () => {
    // A criterion merely LISTING the error enum must not read as an assertion.
    const codes = extractHttpStatusCodes(
      '`code` is drawn from the enum (UNAUTHORIZED, FORBIDDEN, NOT_FOUND)'
    )
    expect([...codes]).toEqual([])
  })
})

describe('stripSpecIdPrefix', () => {
  test('removes the "SPEC-ID: " prefix', () => {
    expect(stripSpecIdPrefix('API-TABLES-LIST-004: should return 404')).toBe('should return 404')
  })

  test('leaves an unprefixed title untouched', () => {
    expect(stripSpecIdPrefix('should return 404')).toBe('should return 404')
  })

  test('handles a REGRESSION id', () => {
    expect(stripSpecIdPrefix('API-DB-REGRESSION: full journey')).toBe('full journey')
  })
})

describe('criterionTitleOverlap', () => {
  test('scores identical wording as 1', () => {
    expect(criterionTitleOverlap('creates a record', 'creates a record')).toBe(1)
  })

  test('scores disjoint wording as 0', () => {
    expect(criterionTitleOverlap('creates a record', 'deletes a bucket')).toBe(0)
  })

  test('is min-normalised so a terse title is not penalised for length', () => {
    const score = criterionTitleOverlap(
      'creates a record with every supported field type populated',
      'creates a record'
    )
    expect(score).toBe(1)
  })

  test('returns 1 (no signal) when a side tokenizes empty', () => {
    expect(criterionTitleOverlap('the and for', 'creates a record')).toBe(1)
  })

  // ─── backtick code spans ────────────────────────────────────────
  //
  // The tokenizer drops the delimiters of a backtick code span, never its
  // CONTENTS. Acceptance criteria backtick their identifiers as the docs style
  // guide requires; test titles carry the same identifiers as bare prose, so
  // dropping the contents would lower the score of a criterion that follows the
  // style guide.

  test('counts an identifier shared ONLY inside a code span', () => {
    // The load-bearing case: every shared word sits inside backticks on the
    // criterion side and is bare prose on the title side. Deleting span
    // contents scored this 0 — the criterion and the title describe the same
    // thing in the same words.
    expect(criterionTitleOverlap('`fieldName` is rejected', 'rejects an unknown fieldName')).toBe(
      0.5
    )
  })

  test('counts several backticked identifiers against their bare forms', () => {
    expect(
      criterionTitleOverlap(
        '`accountId` and `bucketId` are scoped',
        'scopes accountId and bucketId'
      )
    ).toBeCloseTo(2 / 3, 10)
  })

  test('scores a fully-backticked criterion instead of going blind', () => {
    // A criterion made only of code spans tokenized EMPTY, which
    // criterionTitleOverlap reads as "no signal" and returns 1 — silently
    // exempting the row from reconciliation in either direction.
    expect(criterionTitleOverlap('`fieldName`', 'rejects an unknown value')).toBe(0)
  })

  test('does not treat the backtick itself as part of a token', () => {
    // Delimiters become separators, so `record` and record are one token.
    expect(criterionTitleOverlap('`record`', 'record')).toBe(1)
  })

  test('still scores disjoint wording as 0 when code spans are present', () => {
    // Negative control: keeping span contents must not manufacture overlap.
    expect(criterionTitleOverlap('creates a `record`', 'deletes a `bucket`')).toBe(0)
  })
})

// ─── test-title capture patterns ──────────────────────────────────
//
// A title may hold a quote of another kind. A character class such as
// `['"`]([^'"`]+)['"`]` stops at the first inner quote of ANY kind and captures
// `access: 'authenticated' returns 401 …` as `access:`, which would hide the
// status code from `extractHttpStatusCodes` (blinding the
// AC_TEST_STATUS_CONFLICT hard error) and feed truncated text to
// `--sync-criteria-all`, which writes the map back into docs files.

/** Capture every title in `content` with a global pattern, resetting state. */
const captureAll = (pattern: RegExp, content: string): string[] => {
  pattern.lastIndex = 0
  const out: string[] = []
  let match: RegExpExecArray | null
  while ((match = pattern.exec(content)) !== null) out.push(match[2] as string)
  pattern.lastIndex = 0
  return out
}

describe('TEST_PATTERN title capture', () => {
  test('captures through single quotes nested in a double-quoted title', () => {
    const content = `test("access: 'authenticated' returns 401 to anonymous", async () => {})`
    expect(captureAll(TEST_PATTERN, content)).toEqual([
      "access: 'authenticated' returns 401 to anonymous",
    ])
  })

  test('captures through an apostrophe inside a single-quoted title', () => {
    const content = `test('users matching a bucket\\'s permissions.sign can sign', async () => {})`
    // The escape is kept verbatim; what matters is that capture does not stop
    // at the apostrophe.
    expect(captureAll(TEST_PATTERN, content)[0]).toContain('permissions.sign can sign')
  })

  test('captures through double quotes nested in a single-quoted title', () => {
    const content = `test('emits bucket.files.queried with resource.type === "bucket"', async () => {})`
    expect(captureAll(TEST_PATTERN, content)).toEqual([
      'emits bucket.files.queried with resource.type === "bucket"',
    ])
  })

  test('captures through backticks nested in a single-quoted title', () => {
    const content = `test('provider failure marks \`failed\`; no 5xx to the caller', async () => {})`
    expect(captureAll(TEST_PATTERN, content)).toEqual([
      'provider failure marks `failed`; no 5xx to the caller',
    ])
  })

  test('captures across the multi-line test(\\n  title,\\n  { tag } ) form', () => {
    const content = [
      'test(',
      `  "APP-FORMS-087: access: 'authenticated' returns 401",`,
      '  { tag: ["@spec"] },',
      '  async () => {}',
      ')',
    ].join('\n')
    expect(captureAll(TEST_PATTERN, content)).toEqual([
      "APP-FORMS-087: access: 'authenticated' returns 401",
    ])
  })

  test('does not run past the closing delimiter into the next test', () => {
    const content = [
      `test('first title', async () => {})`,
      `test('second title', async () => {})`,
    ].join('\n')
    expect(captureAll(TEST_PATTERN, content)).toEqual(['first title', 'second title'])
  })

  test('makes the status code in a quote-bearing title visible to extractHttpStatusCodes', () => {
    // The consequence that matters: truncation blinded the hard-error gate.
    const content = `test("access: 'authenticated' returns 401 to anonymous", async () => {})`
    const title = captureAll(TEST_PATTERN, content)[0] as string
    expect([...extractHttpStatusCodes(title)]).toEqual(['401'])
  })
})

describe('TEST_FIXME_PATTERN title capture', () => {
  test('captures through a nested quote of a different kind', () => {
    const content = `test.fixme("returns 'draft' until the record is published", async () => {})`
    expect(captureAll(TEST_FIXME_PATTERN, content)).toEqual([
      "returns 'draft' until the record is published",
    ])
  })
})

describe('DESCRIBE_PATTERN title capture', () => {
  test('captures through a nested quote of a different kind', () => {
    const content = `test.describe("US-FORMS-012: form access: 'authenticated'", () => {})`
    expect(`${content}`.match(DESCRIBE_PATTERN)?.[2]).toBe(
      "US-FORMS-012: form access: 'authenticated'"
    )
  })
})

describe('findCriterionTitleMismatches', () => {
  const titles = new Map<string, string>([
    ['API-X-001', 'API-X-001: should return 404 when user lacks permission (S1)'],
    ['API-X-002', 'API-X-002: should return 403 when user lacks permission'],
    ['API-X-REGRESSION', 'API-X-REGRESSION: full journey across every surface'],
  ])

  test('DETECTS a status conflict as a hard-error kind', () => {
    const content = '| API-X-001 | Returns 403 when user lacks permission | ✅ |'
    const found = findCriterionTitleMismatches('f.md', content, titles)
    expect(found).toHaveLength(1)
    expect(found[0]?.kind).toBe('status-conflict')
    expect(found[0]?.criterionCodes).toEqual(['403'])
    expect(found[0]?.titleCodes).toEqual(['404'])
    expect(found[0]?.line).toBe(1)
  })

  test('does NOT flag agreeing status codes', () => {
    const content = '| API-X-002 | Returns 403 when user lacks permission | ✅ |'
    expect(findCriterionTitleMismatches('f.md', content, titles)).toEqual([])
  })

  test('does NOT raise a status conflict when only one side names a status', () => {
    const content = '| API-X-001 | Denies access for an unprivileged user | ✅ |'
    const found = findCriterionTitleMismatches('f.md', content, titles)
    expect(found.every((m) => m.kind !== 'status-conflict')).toBe(true)
  })

  test('EXEMPTS -REGRESSION rows from the low-overlap signal', () => {
    // Paraphrasing is correct by design for a regression row: one workflow
    // test folds in many criteria, so wording will never match closely.
    const content =
      '| API-X-REGRESSION | Operator completes onboarding then archives the workspace | ✅ |'
    expect(findCriterionTitleMismatches('f.md', content, titles)).toEqual([])
  })

  test('DOES flag a non-REGRESSION row with the same paraphrasing', () => {
    // Negative control for the exemption above — proves it is scoped to
    // -REGRESSION and not silently swallowing every low-overlap row.
    const localTitles = new Map([['API-X-003', 'API-X-003: full journey across every surface']])
    const content = '| API-X-003 | Operator completes onboarding then archives the workspace | ✅ |'
    const found = findCriterionTitleMismatches('f.md', content, localTitles)
    expect(found).toHaveLength(1)
    expect(found[0]?.kind).toBe('low-overlap')
  })

  test('skips rows whose spec ID has no linked test', () => {
    const content = '| API-UNKNOWN-001 | Returns 403 for anyone | ✅ |'
    expect(findCriterionTitleMismatches('f.md', content, titles)).toEqual([])
  })

  test('ignores US- cross-reference rows', () => {
    const content = '| US-X-001 | Returns 403 when user lacks permission | ✅ |'
    expect(findCriterionTitleMismatches('f.md', content, titles)).toEqual([])
  })

  test('reports the correct 1-based line number in a multi-line document', () => {
    const content = [
      '# Heading',
      '',
      '| Spec ID | Criterion | Status |',
      '| ------- | --------- | ------ |',
      '| API-X-001 | Returns 403 when user lacks permission | ✅ |',
    ].join('\n')
    const found = findCriterionTitleMismatches('f.md', content, titles)
    expect(found[0]?.line).toBe(5)
  })
})

// ─── isSimpleSchemaProperty ───────────────────────────────────────
//
// Classifies a top-level AppSchema property as "lives in one .ts file" vs
// "needs a folder". `validateSchemaStructure` turns a COMPLEX verdict into an
// `AppSchema property "x" has no matching folder` error, so a misclassification
// is not a silent pass — it is a permanent false error in the one list whose job
// is to make a genuinely missing folder visible.
//
// The case to hold: `Schema.optional(X)` publishes as
// `anyOf: [X, { type: 'null' }]`, so an optional scalar carries no `type` at the
// node's top level and is still simple.
describe('isSimpleSchemaProperty', () => {
  test('a required scalar is simple', () => {
    expect(isSimpleSchemaProperty({ type: 'string' }, {})).toBe(true)
  })

  test('an OPTIONAL scalar is simple even though Effect 4 wraps it in anyOf', () => {
    // The regression. Before the fix this read `type` off the wrapper, found
    // `undefined`, and returned false — demanding a folder for `description.ts`.
    expect(isSimpleSchemaProperty({ anyOf: [{ type: 'string' }, { type: 'null' }] }, {})).toBe(true)
  })

  test('an optional object is complex', () => {
    expect(
      isSimpleSchemaProperty(
        { anyOf: [{ type: 'object', properties: { a: { type: 'string' } } }, { type: 'null' }] },
        {}
      )
    ).toBe(false)
  })

  test('an optional array is complex', () => {
    expect(
      isSimpleSchemaProperty(
        { anyOf: [{ type: 'array', items: { $ref: '#/$defs/Thing' } }, { type: 'null' }] },
        { Thing: { type: 'object', properties: { a: { type: 'string' } } } }
      )
    ).toBe(false)
  })

  test('a $ref to an object def is complex', () => {
    expect(
      isSimpleSchemaProperty(
        { $ref: '#/$defs/Thing' },
        { Thing: { type: 'object', properties: { a: { type: 'string' } } } }
      )
    ).toBe(false)
  })

  // Anti-vacuity, and the half a synthetic fixture cannot give: the assertions
  // above all pass against a hand-built node, so they stay green even if the
  // REAL published shape moves again. These pin the classification against the
  // live AppSchema, naming both sides — a collapse in either direction (all
  // simple, or all complex) fails here rather than turning into folder findings
  // nobody reads.
  test('classifies the real AppSchema top-level properties correctly', async () => {
    const { generateAppJsonSchema } = await import('../../src/domain/models/app/app-json-schema')
    const schema = generateAppJsonSchema() as Record<string, unknown>
    const defs = (schema['$defs'] ?? {}) as Record<string, unknown>

    const rootRef = schema['$ref'] as string | undefined
    const root =
      typeof rootRef === 'string'
        ? ((defs[rootRef.replace(/^#\/\$defs\//, '')] as Record<string, unknown>) ?? schema)
        : schema
    const props = (root['properties'] ?? {}) as Record<string, Record<string, unknown>>

    const simple = Object.keys(props)
      .filter((key) => isSimpleSchemaProperty(props[key] as Record<string, unknown>, defs))
      .sort()

    // `name` is required (never anyOf-wrapped); the other four (`admin`,
    // `description`, `displayName`, `version`) are optional scalars and are
    // precisely the ones the Effect 4 wrapper hid. `badge` is
    // absent by design: it is a boolean-or-object union, so it lives in a
    // folder. `admin` is the strongest of the four, because it needs BOTH unwrappings: it
    // publishes as `anyOf: [{ $ref: '#/$defs/AdminConfig' }, { type: 'null' }]`
    // and that def is a bare `{ type: 'boolean' }`, so it only reads as simple
    // if the classifier strips the optional-null wrapper AND then follows the
    // $ref into `$defs`. The other three carry their scalar inline.
    expect(simple).toEqual(['admin', 'description', 'displayName', 'name', 'version'])

    // The complex side, spot-checked on one object and one array property, so
    // an over-eager unwrapper that starts calling everything simple is caught.
    expect(isSimpleSchemaProperty(props['design'] as Record<string, unknown>, defs)).toBe(false)
    expect(isSimpleSchemaProperty(props['tables'] as Record<string, unknown>, defs)).toBe(false)
  })
})

// ─── stripOptionalNull / findDiscriminatedUnions ──────────────────
//
// Effect 4 publishes `Schema.optional(X)` as `anyOf: [X, { type: 'null' }]`.
// Left on, that wrapper breaks the walk of `findDiscriminatedUnions` three ways
// at once: `items` is invisible (array-union branch skipped), the wrapper itself
// matches as `directBranches` (no discriminator in it), and being truthy it also
// suppresses the object recursion. The walk then returns ZERO unions, and its
// consumer `validateVariantCoverage` asserts "every variant has a spec file"
// over an empty list.
describe('stripOptionalNull', () => {
  test('peels the optional wrapper off a scalar', () => {
    expect(stripOptionalNull({ anyOf: [{ type: 'string' }, { type: 'null' }] }, {})).toEqual({
      type: 'string',
    })
  })

  test('peels the wrapper and follows the $ref underneath', () => {
    const defs = { Thing: { type: 'object', properties: { a: { type: 'string' } } } }
    expect(
      stripOptionalNull({ anyOf: [{ $ref: '#/$defs/Thing' }, { type: 'null' }] }, defs)
    ).toEqual(defs.Thing)
  })

  test('leaves a GENUINE union intact rather than picking a member', () => {
    // The property this helper must not damage: collapsing `[A, B]` to `A`
    // destroys exactly the structure the discriminated-union walk looks for.
    const union = { anyOf: [{ type: 'object' }, { type: 'array' }] }
    expect(stripOptionalNull(union, {})).toEqual(union)
  })

  test('leaves a hypothetical FLATTENED optional union intact', () => {
    // No such shape is emitted today (measured: zero). If that changes, the
    // ambiguous list must be returned untouched, never silently narrowed.
    const flattened = { anyOf: [{ type: 'object' }, { type: 'array' }, { type: 'null' }] }
    expect(stripOptionalNull(flattened, {})).toEqual(flattened)
  })

  test('passes through a node with no union', () => {
    expect(stripOptionalNull({ type: 'string' }, {})).toEqual({ type: 'string' })
  })
})

const variant = (type: Record<string, unknown>) => ({
  type: 'object',
  properties: { type, label: { type: 'string' } },
})
const walk = (items: Record<string, unknown>, defs: Record<string, unknown> = {}) => {
  const results: DiscriminatedUnionInfo[] = []
  findDiscriminatedUnions(
    { type: 'object', properties: { things: { type: 'array', items } } },
    defs,
    '',
    'models',
    'specs',
    results,
    new Set()
  )
  return results
}

describe('findDiscriminatedUnions', () => {
  test('finds the real AppSchema discriminated unions (guards against a silent zero)', async () => {
    const { generateAppJsonSchema } = await import('../../src/domain/models/app/app-json-schema')
    const schema = generateAppJsonSchema() as Record<string, unknown>
    const defs = (schema['$defs'] ?? {}) as Record<string, unknown>

    const rootRef = schema['$ref'] as string | undefined
    const root =
      typeof rootRef === 'string'
        ? ((defs[rootRef.replace(/^#\/\$defs\//, '')] as Record<string, unknown>) ?? schema)
        : schema

    const results: DiscriminatedUnionInfo[] = []
    findDiscriminatedUnions(root, defs, '', 'models', 'specs', results, new Set())

    const paths = [...new Set(results.map((union) => union.schemaPath))].sort()

    // The floor is the whole point: this returned [] under Effect 4 and nothing
    // noticed, because "no unions" and "all unions covered" are indistinguishable
    // downstream. Naming known paths as well as a count means a PARTIAL collapse
    // fails too, not just a total one.
    expect(paths.length).toBeGreaterThanOrEqual(5)
    expect(paths).toContain('components')
    expect(paths).toContain('connections')
    expect(paths).toContain('auth.strategies')

    // Every recorded union must actually carry variants — a union found but
    // emptied of its variant list would re-create the vacuum one level down.
    for (const union of results) {
      expect(union.variants.length, `${union.schemaPath} variants`).toBeGreaterThan(1)
    }
  })

  // `Schema.Union([DiscriminatedUnion, CatchAll])` publishes as a union whose
  // first branch is itself a bare union, a variant's literal may be hoisted to
  // `$defs`, and the catch-all's discriminator admits several literals. The
  // component template schema took exactly this shape and `components` dropped
  // out of the list with no other symptom.
  test('sees through a nested union, a $ref literal and a covered catch-all branch', () => {
    const results = walk(
      {
        anyOf: [
          {
            anyOf: [
              variant({ type: 'string', enum: ['a'] }),
              variant({ $ref: '#/$defs/Literal_b' }),
              variant({ const: 'c' }),
            ],
          },
          variant({ anyOf: [{ enum: ['a'] }, { $ref: '#/$defs/Literal_b' }, { const: 'c' }] }),
        ],
      },
      { Literal_b: { type: 'string', enum: ['b'] } }
    )
    expect(results.map((union) => [union.schemaPath, union.variants])).toEqual([
      ['things', ['a', 'b', 'c']],
    ])
  })

  test('refuses a catch-all branch admitting a value no variant carries', () => {
    const results = walk({
      anyOf: [
        variant({ enum: ['a'] }),
        variant({ enum: ['b'] }),
        variant({ anyOf: [{ enum: ['a'] }, { enum: ['z'] }] }),
      ],
    })
    expect(results).toEqual([])
  })
})

// ─── isObjectUnionSchema ──────────────────────────────────────────
//
// "Is this property a union OF OBJECTS" gates whether name-mirroring walks a
// folder's children or skips orphan detection for them. It must require TWO
// object branches: Effect 4 wraps every optional object as
// `anyOf: [{…object…}, { type: 'null' }]`, so a one-branch test calls every
// optional object a union and silently switches the folder's checks off.
describe('isObjectUnionSchema', () => {
  test('an OPTIONAL object is not a union', () => {
    // The regression: `.some(branch is object)` answered true here.
    expect(
      isObjectUnionSchema(
        { anyOf: [{ type: 'object', properties: { a: { type: 'string' } } }, { type: 'null' }] },
        {}
      )
    ).toBe(false)
  })

  test('a genuine two-object union IS a union', () => {
    expect(
      isObjectUnionSchema(
        {
          anyOf: [
            { type: 'object', properties: { type: { const: 'a' } } },
            { type: 'object', properties: { type: { const: 'b' } } },
          ],
        },
        {}
      )
    ).toBe(true)
  })

  test('a union of scalars is not an object union', () => {
    expect(isObjectUnionSchema({ anyOf: [{ type: 'string' }, { type: 'number' }] }, {})).toBe(false)
  })

  test('the real AppSchema object properties are not mistaken for unions', async () => {
    const { generateAppJsonSchema } = await import('../../src/domain/models/app/app-json-schema')
    const schema = generateAppJsonSchema() as Record<string, unknown>
    const defs = (schema['$defs'] ?? {}) as Record<string, unknown>
    const rootRef = schema['$ref'] as string | undefined
    const root =
      typeof rootRef === 'string'
        ? ((defs[rootRef.replace(/^#\/\$defs\//, '')] as Record<string, unknown>) ?? schema)
        : schema
    const props = (root['properties'] ?? {}) as Record<string, Record<string, unknown>>

    // Each of these is a plain optional object, not a union: its folder must be
    // walked.
    for (const key of ['design', 'languages', 'auth', 'llms', 'palette']) {
      expect(isObjectUnionSchema(props[key] as Record<string, unknown>, defs), key).toBe(false)
    }
  })
})

// ─── validateNameMirroring: optional-object recursion ─────────────
//
// Proves the CALL SITE, not just the predicate. `isObjectUnionSchema` was always
// correct; the bug was a second, looser copy of it inlined here. When that copy
// said "union", the child folder was walked with `{ properties: {} }` and
// `isUnionParent = true`, which turns orphan detection OFF — so the failure mode
// was a folder silently stopping being checked, not a wrong message.
describe('validateNameMirroring — optional object children', () => {
  test('still reports an orphan inside an OPTIONAL object property folder', async () => {
    const { mkdtemp, mkdir, writeFile } = await import('node:fs/promises')
    const { tmpdir } = await import('node:os')

    const root = trackScratch(await mkdtemp(join(tmpdir(), 'sovrium-mirroring-')))
    const themeDir = join(root, 'theme')
    await mkdir(themeDir, { recursive: true })
    // `colors` is a real schema key; `stowaway` is not — and the barrel
    // re-exports it, so it is part of the public surface and must be flagged.
    await writeFile(join(themeDir, 'colors.ts'), 'export const colors = {}\n')
    await writeFile(join(themeDir, 'stowaway.ts'), 'export const stowaway = {}\n')
    await writeFile(
      join(themeDir, 'index.ts'),
      "export * from './colors'\nexport * from './stowaway'\n"
    )

    // `theme` exactly as Effect 4 publishes an optional object.
    const parent = {
      properties: {
        theme: {
          anyOf: [
            {
              type: 'object',
              properties: { colors: { type: 'object', properties: { a: { type: 'string' } } } },
            },
            { type: 'null' },
          ],
        },
      },
    }

    const issues: NameMirroringIssue[] = []
    await validateNameMirroring(parent, root, {}, '', issues)

    const orphans = issues.filter((issue) => issue.kind === 'orphan').map((issue) => issue.name)

    // Before the fix this array was EMPTY: `theme` read as a union, so its
    // folder was walked with orphan detection disabled.
    expect(orphans).toContain('stowaway.ts')
  })
})

// ─── validateNameMirroring: the directory's own composer ──────────
//
// A file may define the schema of the directory it lives in. The key check alone
// offers only the node's CHILD keys as names, so `design/enabled.ts` would pass
// and `design/design.ts` could not. The rule below accepts the composer, and it is
// deliberately split by what the directory IS —
// blessing `<dir>.ts` everywhere would also bless the array wrappers
// `tables/tables.ts` and `pages/pages.ts`, which are real findings.

describe('singularizeFolderName', () => {
  test.each([
    // Not `replace(/s$/, '')`: `indexes` would give `indexe`, a name no file has.
    ['indexes', 'index'],
    ['boxes', 'box'],
    ['addresses', 'address'],
    ['statuses', 'status'],
    ['branches', 'branch'],
    ['categories', 'category'],
    ['tables', 'table'],
    ['pages', 'page'],
    ['buckets', 'bucket'],
    ['foreign-keys', 'foreign-key'],
    // Not plurals: a `-ss` ending, and a name that is already singular.
    ['css', 'css'],
    ['design', 'design'],
    ['auth', 'auth'],
  ])('singularises %s → %s', (input, expected) => {
    expect(singularizeFolderName(input)).toBe(expected)
  })
})

describe('acceptedCompositionNames', () => {
  test('CLASS B — an object folder accepts `<dir>.ts` and its singular', () => {
    expect([...acceptedCompositionNames({ kind: 'object', name: 'design' })]).toContain('design')
    expect([...acceptedCompositionNames({ kind: 'object', name: 'meta' })]).toContain('meta')
    // `languages/` holds ONE node describing the language configuration, so its
    // composer reads in the singular.
    expect([...acceptedCompositionNames({ kind: 'object', name: 'languages' })]).toContain(
      'language'
    )
  })

  test('an ARRAY folder does NOT accept `<dir>.ts` — the wrappers stay findings', () => {
    for (const name of ['tables', 'pages', 'buckets']) {
      expect([...acceptedCompositionNames({ kind: 'array-item', name })], name).not.toContain(name)
      expect([...acceptedCompositionNames({ kind: 'array-item', name })], name).toContain(
        singularizeFolderName(name)
      )
    }
  })

  test('CLASS C — an array folder whose singular is the barrel accepts the qualified form', () => {
    const names = acceptedCompositionNames({ kind: 'array-item', name: 'indexes' }, 'tables')
    // `index.ts` is the barrel, so the item module cannot take the singular.
    expect([...names]).toContain('table-index')
    expect([...names]).toContain('index')
  })

  test('CLASS D — an array folder accepts the item schema’s own `$defs` identity', () => {
    const names = acceptedCompositionNames({
      kind: 'array-item',
      name: 'actions',
      itemDefName: 'ActionTemplate',
    })
    // Matched by IDENTITY, not by filename: `actions/action-template.ts` defines
    // the item schema `ActionTemplate`, while the folder's own singular
    // `action` belongs to an unrelated inner schema the barrel never exports.
    expect([...names]).toContain('action-template')
  })

  test('an anonymous inline item leaves the identity rule inert', () => {
    const names = acceptedCompositionNames({ kind: 'array-item', name: 'indexes' })
    expect([...names]).toEqual(['index'])
  })

  test('the root (no folder node) accepts nothing extra', () => {
    expect(acceptedCompositionNames(undefined).size).toBe(0)
  })
})

const makeDir = async (): Promise<string> => {
  const { mkdtemp } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  return mkdtemp(join(tmpdir(), 'sovrium-composer-')).then(trackScratch)
}

describe('validateNameMirroring — composer files', () => {
  test('CLASS B — accepts `design/design.ts` while still flagging a real orphan', async () => {
    const { mkdir, writeFile } = await import('node:fs/promises')
    const root = await makeDir()
    const designDir = join(root, 'design')
    await mkdir(designDir, { recursive: true })
    await writeFile(join(designDir, 'design.ts'), 'export const DesignSchema = {}\n')
    await writeFile(join(designDir, 'colors.ts'), 'export const colors = {}\n')
    await writeFile(join(designDir, 'stowaway.ts'), 'export const stowaway = {}\n')
    await writeFile(
      join(designDir, 'index.ts'),
      "export * from './design'\nexport * from './colors'\nexport * from './stowaway'\n"
    )

    const parent = {
      properties: {
        design: {
          type: 'object',
          properties: { colors: { type: 'object', properties: { a: { type: 'string' } } } },
        },
      },
    }

    const issues: NameMirroringIssue[] = []
    await validateNameMirroring(parent, root, {}, '', issues)
    const orphans = issues.filter((i) => i.kind === 'orphan').map((i) => i.name)

    expect(orphans).not.toContain('design.ts')
    // NEGATIVE CONTROL: the composer rule widens by exactly one name. A
    // genuinely mis-named re-exported file is still a finding.
    expect(orphans).toContain('stowaway.ts')
  })

  test('an ARRAY folder still reports its `<dir>.ts` wrapper', async () => {
    const { mkdir, writeFile } = await import('node:fs/promises')
    const root = await makeDir()
    const tablesDir = join(root, 'tables')
    await mkdir(tablesDir, { recursive: true })
    await writeFile(join(tablesDir, 'tables.ts'), 'export const TablesSchema = {}\n')
    await writeFile(join(tablesDir, 'table.ts'), 'export const TableSchema = {}\n')
    await writeFile(
      join(tablesDir, 'index.ts'),
      "export * from './tables'\nexport * from './table'\n"
    )

    const parent = {
      properties: {
        tables: {
          type: 'array',
          items: { type: 'object', properties: { name: { type: 'string' } } },
        },
      },
    }

    const issues: NameMirroringIssue[] = []
    await validateNameMirroring(parent, root, {}, '', issues)
    const orphans = issues.filter((i) => i.kind === 'orphan').map((i) => i.name)

    expect(orphans).toContain('tables.ts')
    expect(orphans).not.toContain('table.ts')
  })

  test('CLASS C — accepts `tables/indexes/table-index.ts`', async () => {
    // A synthetic tree and schema: `tables[].indexes` left the real schema,
    // and this is still the shape the qualified form exists for.
    const { mkdir, writeFile } = await import('node:fs/promises')
    const root = await makeDir()
    const indexesDir = join(root, 'tables', 'indexes')
    await mkdir(indexesDir, { recursive: true })
    await writeFile(join(root, 'tables', 'table.ts'), 'export const TableSchema = {}\n')
    await writeFile(join(root, 'tables', 'index.ts'), "export * from './table'\n")
    await writeFile(join(indexesDir, 'table-index.ts'), 'export const TableIndexSchema = {}\n')
    await writeFile(join(indexesDir, 'stowaway.ts'), 'export const stowaway = {}\n')
    await writeFile(
      join(indexesDir, 'index.ts'),
      "export * from './table-index'\nexport * from './stowaway'\n"
    )

    const parent = {
      properties: {
        tables: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              indexes: {
                type: 'array',
                // Anonymous inline item — no `$defs` identity to match on.
                items: { type: 'object', properties: { name: { type: 'string' } } },
              },
            },
          },
        },
      },
    }

    const issues: NameMirroringIssue[] = []
    await validateNameMirroring(parent, root, {}, '', issues)
    const orphans = issues.filter((i) => i.kind === 'orphan').map((i) => i.name)

    // POSITIVE CONTROL first: without it, a walk that never reached
    // `tables/indexes/` would satisfy the assertion below vacuously.
    expect(orphans).toContain('stowaway.ts')
    expect(orphans).not.toContain('table-index.ts')
  })

  test('CLASS D — accepts the item module named after the item’s `$defs` key', async () => {
    const { mkdir, writeFile } = await import('node:fs/promises')
    const root = await makeDir()
    const actionsDir = join(root, 'actions')
    await mkdir(actionsDir, { recursive: true })
    await writeFile(join(actionsDir, 'action-template.ts'), 'export const T = {}\n')
    await writeFile(join(actionsDir, 'stowaway.ts'), 'export const stowaway = {}\n')
    await writeFile(
      join(actionsDir, 'index.ts'),
      "export * from './action-template'\nexport * from './stowaway'\n"
    )

    const defs = {
      ActionTemplate: {
        type: 'object',
        properties: { name: { type: 'string' }, action: { type: 'object', properties: {} } },
      },
    }
    const parent = {
      properties: {
        actions: { type: 'array', items: { $ref: '#/$defs/ActionTemplate' } },
      },
    }

    const issues: NameMirroringIssue[] = []
    await validateNameMirroring(parent, root, defs, '', issues)
    const orphans = issues.filter((i) => i.kind === 'orphan').map((i) => i.name)

    expect(orphans).toContain('stowaway.ts') // positive control — the walk got here
    expect(orphans).not.toContain('action-template.ts')
  })
})

// ─── getIndexReexportedBaseNames: type-only re-exports ────────────
//
// A module published as TYPES was invisible to the barrel reader, so the
// orphan check skipped it entirely — a file it cannot see is a file it makes
// no claim about. `languages/translations.ts` was published exactly that way.

describe('getIndexReexportedBaseNames — re-export spellings', () => {
  test('sees a module re-exported as types only', async () => {
    const { mkdtemp, writeFile } = await import('node:fs/promises')
    const { tmpdir } = await import('node:os')
    const dir = trackScratch(await mkdtemp(join(tmpdir(), 'sovrium-barrel-')))
    await writeFile(
      join(dir, 'index.ts'),
      [
        "export * from './language'",
        "export type { TranslationKey, Translations } from './translations'",
        "export * as meta from './meta'",
        "export { Thing } from './thing'",
      ].join('\n')
    )

    const names = await getIndexReexportedBaseNames(dir)
    expect(names?.has('language')).toBe(true)
    expect(names?.has('translations')).toBe(true)
    expect(names?.has('meta')).toBe(true)
    expect(names?.has('thing')).toBe(true)
  })

  test('the real languages barrel publishes `translations`', async () => {
    const names = await getIndexReexportedBaseNames(
      join(process.cwd(), 'src/domain/models/app/languages')
    )
    expect(names?.has('translations')).toBe(true)
  })
})

describe('extractRegressionStepTitles', () => {
  test('reads the titles of real test.step calls', () => {
    const source = `
      await test.step('APP-TABLES-001: creates a record', async () => {})
      await test.step("APP-TABLES-002: updates it", async () => {})
      await test.step(\`APP-TABLES-003: deletes it\`, async () => {})
    `
    expect(extractRegressionStepTitles(source)).toEqual([
      'APP-TABLES-001: creates a record',
      'APP-TABLES-002: updates it',
      'APP-TABLES-003: deletes it',
    ])
  })

  test('a spec ID in a COMMENT is not a step — this is the whole point', () => {
    // The previous implementation asked `rawContent.includes(id)`, which this
    // source satisfies for APP-TABLES-004 while covering nothing.
    const source = `
      // TODO: APP-TABLES-004 still needs a step here
      await test.step('APP-TABLES-005: real', async () => {})
    `
    const titles = extractRegressionStepTitles(source)
    expect(titles).toEqual(['APP-TABLES-005: real'])
    expect(titles.some((t) => t.includes('APP-TABLES-004'))).toBe(false)
  })

  test('a commented-out step does not count', () => {
    const source = `// await test.step('APP-TABLES-006: disabled', async () => {})`
    expect(extractRegressionStepTitles(source)).toEqual([])
  })

  test('a plain test(...) title is not a step title', () => {
    const source = `test('APP-TABLES-007: @spec something', async () => {})`
    expect(extractRegressionStepTitles(source)).toEqual([])
  })

  test('returns nothing for source with no steps at all', () => {
    expect(extractRegressionStepTitles('const x = 1')).toEqual([])
  })
})

// ─── open records: extractValidPaths / extractCheckableYamlKeys / typos ──
//
// `validateYamlKeyTypos` compares the keys of a doc's YAML config block against
// the AppSchema property vocabulary. Keys nested inside an OPEN RECORD are
// free-form DATA, so they are legitimately absent from that vocabulary, and some
// sit one edit away from a real property: judged, they would be hard errors on
// correct documentation:
//
//   theme.colors.border               → "order"   (a canonical colour ROLE key;
//                                        DESIGN_COLOR_VARS maps it to --border)
//   theme.colors.accent               → "accept"
//   ...props.headers.Accept           → "accept"  (an HTTP header)
//   pages.meta.schema.@type           → "type"    (JSON-LD)
//   pages.scripts.config.apiUrl       → "appUrl"  (author-defined script config)
//
// The exclusion is DERIVED from the generated JSON Schema, never hardcoded, so a
// record added/removed/renamed in src/domain/models/app/ updates it automatically.

// Module-scope helpers for the open-record tests (unicorn/consistent-function-scoping).
const recordsOf = (schema: Record<string, unknown>) => extractValidPaths(schema).recordPaths

const yamlDoc = (yaml: string) =>
  ({
    path: '/x/doc.md',
    relativePath: 'doc.md',
    hasH1: true,
    hasFeatureArea: true,
    stories: [],
    issues: [],
    rawContent: '```yaml\n' + yaml + '\n```\n',
  }) as unknown as UserStoryFileValidation

const realSchema = async () => {
  const { generateAppJsonSchema } = await import('../../src/domain/models/app/app-json-schema')
  const jsonSchema = generateAppJsonSchema() as Record<string, unknown>
  const { recordPaths } = extractValidPaths(jsonSchema)
  const schemaPropertyNames = extractAllSchemaPropertyNames(jsonSchema)
  const topLevelKeys = new Set(
    Object.keys((jsonSchema['properties'] ?? {}) as Record<string, unknown>)
  )
  const check = (yaml: string) =>
    validateYamlKeyTypos([yamlDoc(yaml)], schemaPropertyNames, topLevelKeys, recordPaths)
  return { recordPaths, check }
}

// Dot-paths erase union arms. Two arms of a discriminated union can put a
// free-form record and a struct at the SAME dot-path; no config is in both
// arms at once, so one arm's structure must not veto the other's record.
// (Real case: `flow/stop`'s `props.output` vs `document/*`'s.)
const ACTIONS_UNION = (stopOutput: Record<string, unknown>) => ({
  properties: {
    actions: {
      type: 'array',
      items: {
        anyOf: [{ $ref: '#/$defs/StopAction' }, { $ref: '#/$defs/PdfAction' }],
      },
    },
  },
  $defs: {
    StopAction: {
      type: 'object',
      properties: {
        type: { type: 'string', enum: ['flow'] },
        operator: { type: 'string', enum: ['stop'] },
        props: { type: 'object', properties: { output: stopOutput } },
      },
    },
    PdfAction: {
      type: 'object',
      properties: {
        type: { const: 'document' },
        operator: { const: 'generatePdf' },
        props: {
          type: 'object',
          properties: {
            output: { type: 'object', properties: { filename: {}, bucket: {} } },
          },
        },
      },
    },
  },
})

describe('extractValidPaths — open-record detection', () => {
  test('patternProperties marks an open record', () => {
    const rp = recordsOf({
      properties: { theme: { properties: { colors: { patternProperties: {} } } } },
    })
    expect(rp.has('theme.colors')).toBe(true)
  })

  test('`type: object` with no property constraint is an open record', () => {
    // How Effect 4 serialises Schema.Record(Schema.String, Schema.Unknown): an
    // `unknown` VALUE type constrains nothing, so no additionalProperties is emitted.
    const rp = recordsOf({
      properties: { scripts: { properties: { config: { type: 'object' } } } },
    })
    expect(rp.has('scripts.config')).toBe(true)
  })

  test('an annotation-only node is an open record', () => {
    // A bare Schema.Unknown whose `$id` marker was dropped by an enclosing
    // annotate()/optional()/NullOr() wrapper, e.g. anyOf: [{}, {type: 'null'}].
    const rp = recordsOf({
      properties: { meta: { properties: { schema: { anyOf: [{}, { type: 'null' }] } } } },
    })
    expect(rp.has('meta.schema')).toBe(true)
  })

  test('a struct with named properties is NOT an open record', () => {
    const rp = recordsOf({
      properties: { meta: { type: 'object', properties: { title: { type: 'string' } } } },
    })
    expect(rp.has('meta')).toBe(false)
  })

  test('an explicitly closed empty object is NOT an open record', () => {
    const rp = recordsOf({
      properties: { locked: { type: 'object', additionalProperties: false } },
    })
    expect(rp.has('locked')).toBe(false)
  })

  test('a structured union branch VETOES an inferred record', () => {
    // Schema.Union([Schema.Record(String, Unknown), SomeStruct]) — one branch
    // constrains nothing, the other is a real struct. Inferring "open record"
    // here would silently switch off key checking for the struct's own keys.
    const rp = recordsOf({
      properties: {
        analytics: {
          anyOf: [{ type: 'object' }, { type: 'object', properties: { providers: {} } }],
        },
      },
    })
    expect(rp.has('analytics')).toBe(false)
  })

  test('a structured branch reachable only through $ref also vetoes', () => {
    const rp = recordsOf({
      $defs: { Item: { type: 'object', properties: { kind: { type: 'string' } } } },
      properties: {
        list: { anyOf: [{ type: 'array', items: { $ref: '#/$defs/Item' } }, { type: 'null' }] },
      },
    })
    expect(rp.has('list')).toBe(false)
  })

  test('an EXPLICIT record keyword outranks a structured branch', () => {
    // patternProperties is direct evidence, not an inference, so it is never vetoed.
    const rp = recordsOf({
      properties: {
        bag: { anyOf: [{ patternProperties: {} }, { properties: { known: {} } }] },
      },
    })
    expect(rp.has('bag')).toBe(true)
  })

  test('a non-object leaf is NOT an open record', () => {
    const rp = recordsOf({ properties: { name: { type: 'string', description: 'x' } } })
    expect(rp.has('name')).toBe(false)
  })

  test('a SIBLING discriminated arm does not veto an inferred record', () => {
    const rp = recordsOf(
      ACTIONS_UNION({ anyOf: [{ type: 'object', description: 'free' }, { type: 'null' }] })
    )
    expect(rp.has('actions.props.output')).toBe(true)
  })

  test('an under-specified branch INSIDE one arm is still vetoed by its sibling branch', () => {
    // The veto's original purpose, one level down: the union at `output` itself
    // shares one scope, so its structured branch still keeps key checking on.
    const rp = recordsOf(
      ACTIONS_UNION({ anyOf: [{ type: 'object' }, { type: 'object', properties: { reason: {} } }] })
    )
    expect(rp.has('actions.props.output')).toBe(false)
  })

  test('a union of NON-discriminated members still shares one scope and vetoes', () => {
    // No member pins a literal, so no arm opens: the record at `x.bag` in one
    // member is vetoed by the struct at `x.bag` in the other, exactly as before.
    const rp = recordsOf({
      properties: {
        x: {
          anyOf: [
            { type: 'object', properties: { bag: { type: 'object' } } },
            { type: 'object', properties: { bag: { type: 'object', properties: { k: {} } } } },
          ],
        },
      },
    })
    expect(rp.has('x.bag')).toBe(false)
  })
})

describe('extractCheckableYamlKeys', () => {
  test('skips the whole subtree under an open record', () => {
    const keys = extractCheckableYamlKeys(
      { theme: { colors: { border: '#eee', accent: '#3b82f6' } } },
      new Set(['theme.colors'])
    )
    expect(keys.has('theme')).toBe(true)
    // The record NODE's own key stays checkable — only its subtree is skipped.
    expect(keys.has('colors')).toBe(true)
    expect(keys.has('border')).toBe(false)
    expect(keys.has('accent')).toBe(false)
  })

  test('array indices are transparent, matching extractDotPaths notation', () => {
    const keys = extractCheckableYamlKeys(
      { pages: [{ meta: { schema: { '@type': 'WebApplication' } } }] },
      new Set(['pages.meta.schema'])
    )
    expect(keys.has('meta')).toBe(true)
    expect(keys.has('schema')).toBe(true)
    expect(keys.has('@type')).toBe(false)
  })

  test('keys outside any record are still collected, at any depth', () => {
    const keys = extractCheckableYamlKeys(
      { tables: [{ name: 'posts', fields: [{ label: 'Title' }] }] },
      new Set(['theme.colors'])
    )
    expect([...keys].sort()).toEqual(['fields', 'label', 'name', 'tables'])
  })

  test('an empty recordPaths set collects everything (pre-fix behaviour)', () => {
    const keys = extractCheckableYamlKeys(
      { theme: { colors: { border: '#eee' } } },
      new Set<string>()
    )
    expect(keys.has('border')).toBe(true)
  })
})

describe('validateYamlKeyTypos — open records vs real typos', () => {
  const topLevelKeys = new Set(['theme', 'tables', 'pages', 'automations'])
  const schemaPropertyNames = new Set([
    'theme',
    'tables',
    'pages',
    'automations',
    'colors',
    'order',
    'accept',
    'type',
    'appUrl',
    'description',
    'name',
    'meta',
    'schema',
    'scripts',
    'config',
    'actions',
    'props',
    'headers',
  ])

  const run = (yaml: string, recordPaths: ReadonlySet<string>) =>
    validateYamlKeyTypos([yamlDoc(yaml)], schemaPropertyNames, topLevelKeys, recordPaths)

  test('a REAL typo at a real schema property still ERRORS', () => {
    // The check must not have been weakened into uselessness.
    const issues = run(
      'tables:\n  - name: posts\n    descripton: oops\n',
      new Set(['theme.colors'])
    )
    expect(issues).toHaveLength(1)
    expect(issues[0]?.severity).toBe('error')
    expect(issues[0]?.message).toContain('"descripton"')
    expect(issues[0]?.message).toContain('"description"')
  })

  test('a typo at the open record NODE itself still ERRORS', () => {
    // Skipping a record's SUBTREE must not shield the record key from the check.
    const issues = run('theme:\n  colours:\n    primary: red\n', new Set(['theme.colors']))
    expect(issues.map((i) => i.message)).toEqual([
      'YAML key "colours" looks like a typo for "colors" (edit distance: 1)',
    ])
  })

  test('free-form colour role keys under theme.colors are NOT flagged', () => {
    const yaml = 'theme:\n  colors:\n    border: "#e5e7eb"\n    accent: "#3b82f6"\n'
    expect(run(yaml, new Set(['theme.colors']))).toEqual([])
    // ...and would have been flagged without the exclusion.
    expect(
      run(yaml, new Set<string>())
        .map((i) => i.message)
        .sort()
    ).toEqual([
      'YAML key "accent" looks like a typo for "accept" (edit distance: 1)',
      'YAML key "border" looks like a typo for "order" (edit distance: 1)',
    ])
  })

  test('an HTTP header name under a headers record is NOT flagged', () => {
    const yaml =
      'automations:\n  - name: a\n    actions:\n      - props:\n          headers:\n            Accept: application/json\n'
    expect(run(yaml, new Set(['automations.actions.props.headers']))).toEqual([])
  })

  test('a JSON-LD key under an unknown-typed node is NOT flagged', () => {
    const yaml =
      'pages:\n  - name: home\n    meta:\n      schema:\n        "@type": WebApplication\n'
    expect(run(yaml, new Set(['pages.meta.schema']))).toEqual([])
  })

  test('author-defined script config keys are NOT flagged', () => {
    const yaml = 'pages:\n  - name: home\n    scripts:\n      config:\n        apiUrl: https://x\n'
    expect(run(yaml, new Set(['pages.scripts.config']))).toEqual([])
  })
})

// ─── open records, against the REAL AppSchema ─────────────────────
//
// The unit tests above hand-build recordPaths. This one proves the DERIVATION:
// the four open records that produced the 15 false-positive errors are found in
// the generated JSON Schema itself, with no hardcoded allowlist anywhere.

describe('open-record exclusion against the real AppSchema', () => {
  test('the four open records behind the false positives are DERIVED, not hardcoded', async () => {
    const { recordPaths } = await realSchema()
    for (const path of [
      'design.colors',
      'pages.meta.schema',
      'pages.scripts.config',
      'automations.actions.props.headers',
      // flow/stop's free-form output, sharing its dot-path with document/*'s struct
      'automations.actions.props.output',
    ]) {
      expect(recordPaths.has(path)).toBe(true)
    }
  })

  test('the four real-world false-positive documents are now quiet', async () => {
    const { check } = await realSchema()
    expect(check('theme:\n  colors:\n    border: "#e5e7eb"\n    accent: "#3b82f6"\n')).toEqual([])
    expect(
      check('pages:\n  - id: 1\n    meta:\n      schema:\n        "@type": WebApplication\n')
    ).toEqual([])
    expect(
      check('pages:\n  - id: 1\n    scripts:\n      config:\n        apiUrl: https://x\n')
    ).toEqual([])
    expect(
      check(
        'automations:\n  - name: a\n    actions:\n      - props:\n          headers:\n            Accept: application/json\n'
      )
    ).toEqual([])
  })

  test('a real distance-1 typo at a real schema property is STILL an error', async () => {
    const { check } = await realSchema()
    const issues = check('tables:\n  - name: posts\n    descripton: oops\n')
    expect(issues).toHaveLength(1)
    expect(issues[0]?.severity).toBe('error')
    expect(issues[0]?.message).toBe(
      'YAML key "descripton" looks like a typo for "description" (edit distance: 1)'
    )
  })
})

// ─── recursive $defs: extractValidPaths truncation / foldRecursivePath ────
//
// `extractValidPaths` guards against recursive `$defs` by
// returning at the FIRST revisit, so `pages.components.children` is recorded
// and nothing beneath it. For a cycle-truncated branch, "absent from validPaths"
// therefore means "not checked", never "invalid". Same property, one level of LEGAL recursion apart:
//
//   pages.components.type           → in validPaths
//   pages.components.children.type  → folded onto the path above
//
// The walk also follows ALIAS defs (a `$def` whose whole body is a bare `$ref`, e.g.
// `PageComponentItem -> Union_286`), which a single-hop `resolve()` would
// leave unfollowed.
//
// It records each truncation point with the ancestor prefix expanding the
// same `$def`, and folds sub-paths back onto it. That is strictly stronger than
// abstaining: an ILLEGAL key below `children` still fails, at any depth.

// A minimal recursion routed through an alias def, mirroring the real shape:
// Node.children -> NodeListAlias (bare $ref) -> NodeList (array) -> Node.
const RECURSIVE_ALIAS_SCHEMA: Record<string, unknown> = {
  properties: { root: { $ref: '#/$defs/Node' } },
  $defs: {
    Node: {
      type: 'object',
      properties: {
        type: { type: 'string' },
        children: { $ref: '#/$defs/NodeListAlias' },
      },
    },
    NodeListAlias: { $ref: '#/$defs/NodeList' },
    NodeList: { type: 'array', items: { $ref: '#/$defs/Node' } },
  },
}

const buildRealCoherence = async () => {
  const { generateAppJsonSchema } = await import('../../src/domain/models/app/app-json-schema')
  const jsonSchema = generateAppJsonSchema() as Record<string, unknown>
  const { paths, recordPaths, truncatedPaths } = extractValidPaths(jsonSchema)
  const topLevelKeys = new Set(
    Object.keys((jsonSchema['properties'] ?? {}) as Record<string, unknown>)
  )
  return (yaml: string) =>
    validateYamlConfigCoherence([yamlDoc(yaml)], paths, recordPaths, topLevelKeys, truncatedPaths)
}

/**
 * The real AppSchema's coherence check, built ONCE for the three tests that use it:
 * the path walk costs seconds under load and is a pure function of `AppSchema`, and
 * the returned closure reads its sets without mutating them.
 */
let realCoherenceCache: ReturnType<typeof buildRealCoherence> | undefined
const realCoherence = (): ReturnType<typeof buildRealCoherence> =>
  (realCoherenceCache ??= buildRealCoherence())

describe('extractValidPaths — recursion truncation', () => {
  test('records the truncation point and the anchor expanding the same $def', () => {
    const { paths, truncatedPaths } = extractValidPaths(RECURSIVE_ALIAS_SCHEMA)
    expect(paths.has('root.type')).toBe(true)
    expect(paths.has('root.children')).toBe(true)
    // The guard stopped here, so nothing below was walked...
    expect(paths.has('root.children.type')).toBe(false)
    // ...but WHERE it stopped, and what it stopped on, is now recorded.
    expect(truncatedPaths.get('root.children')).toBe('root')
  })

  test('follows an ALIAS $def instead of dead-ending on its bare $ref', () => {
    // Reaching the truncation at all proves `NodeListAlias -> NodeList` was
    // followed; single-hop resolution stops at `{ $ref: NodeList }`, which has
    // no properties/anyOf/items and would silently record nothing.
    const { truncatedPaths } = extractValidPaths(RECURSIVE_ALIAS_SCHEMA)
    expect(truncatedPaths.size).toBe(1)
  })

  test('a non-recursive schema produces no truncation points', () => {
    const { truncatedPaths } = extractValidPaths({
      properties: { a: { type: 'object', properties: { b: { type: 'string' } } } },
    })
    expect(truncatedPaths.size).toBe(0)
  })
})

// Effect 4 renders a property carrying a key-level description beside a shared
// `$def` as `allOf: [{ $ref }, { description }]` (a bucket file condition's
// `when` and `exemptRoles`). The walk must read through it as it reads a `$ref`.
const KEY_DESCRIBED_SCHEMA: Record<string, unknown> = {
  properties: {
    rule: { allOf: [{ $ref: '#/$defs/Condition' }, { description: 'This use, described' }] },
  },
  $defs: {
    Condition: {
      type: 'object',
      properties: { field: { type: 'string' }, operator: { type: 'string' } },
      additionalProperties: false,
    },
  },
}

const BUCKET_CONDITION_YAML = (when: string): string =>
  'buckets:\n' +
  '  - name: receipts\n' +
  '    permissions:\n' +
  '      fileRules:\n' +
  '        download:\n' +
  '          when:\n' +
  when +
  '          exemptRoles: [admin]\n'

describe('extractValidPaths — a property behind allOf: [$ref, { description }]', () => {
  test('resolves the keys of the referenced definition', () => {
    const { paths } = extractValidPaths(KEY_DESCRIBED_SCHEMA)
    expect([...paths].toSorted()).toEqual(['rule', 'rule.field', 'rule.operator'])
  })

  test('the description member opens no record, so a missing key is still reported', () => {
    const { paths, recordPaths } = extractValidPaths(KEY_DESCRIBED_SCHEMA)
    expect(paths.has('rule.bogus')).toBe(false)
    expect(recordPaths.has('rule')).toBe(false)
    const issues = validateYamlConfigCoherence(
      [yamlDoc('rule:\n  field: x\n  bogus: y\n')],
      paths,
      recordPaths,
      new Set(['rule'])
    )
    expect(issues.map((issue) => issue.message)).toEqual([
      'YAML config path "rule.bogus" does not exist in AppSchema',
    ])
  })

  test('schemaRefOf reads only a described reference, never another allOf', () => {
    const ref = { $ref: '#/$defs/Condition' }
    expect(schemaRefOf(ref)).toBe('#/$defs/Condition')
    expect(schemaRefOf({ allOf: [ref, { description: 'd' }] })).toBe('#/$defs/Condition')
    expect(schemaRefOf({ allOf: [ref], title: 't' })).toBe('#/$defs/Condition')
    // A check member, a second reference, or a constraint on the node is not a described reference.
    expect(schemaRefOf({ allOf: [ref, { pattern: '^a' }] })).toBeUndefined()
    expect(schemaRefOf({ allOf: [ref, { $ref: '#/$defs/Other' }] })).toBeUndefined()
    expect(schemaRefOf({ type: 'object', allOf: [ref] })).toBeUndefined()
    expect(schemaRefOf({ allOf: [{ type: 'object', additionalProperties: {} }] })).toBeUndefined()
  })

  test('an allOf member that is not a $ref opens no record over named properties', () => {
    // The component reference's shape: named keys plus an open-object check.
    // Following that member would make the whole position a free record.
    const { paths, recordPaths } = extractValidPaths({
      properties: {
        ref: {
          type: 'object',
          properties: { name: { type: 'string' } },
          allOf: [{ type: 'object', additionalProperties: {} }],
        },
      },
    })
    expect([...paths].toSorted()).toEqual(['ref', 'ref.name'])
    expect(recordPaths.has('ref')).toBe(false)
  })

  test('the real schema resolves a bucket file condition’s when.field, .operator and .value', async () => {
    const check = await realCoherence()
    expect(
      check(
        BUCKET_CONDITION_YAML(
          '            field: uploadedBy\n' +
            '            operator: eq\n' +
            '            value: $currentUser.id\n'
        )
      )
    ).toEqual([])
  })

  test('the real schema still reports a key a bucket file condition does not have', async () => {
    const check = await realCoherence()
    const reported = check(BUCKET_CONDITION_YAML('            bogusConditionKey: x\n')).map(
      (issue) => issue.message
    )
    expect(reported).toHaveLength(1)
    expect(reported[0]).toContain('"buckets.permissions.fileRules.download.when.bogusConditionKey"')
  })
})

describe('foldRecursivePath', () => {
  const truncated = new Map([['root.children', 'root']])

  test('folds one level of legal recursion onto its anchor', () => {
    expect(foldRecursivePath('root.children.type', truncated)).toBe('root.type')
  })

  test('folds repeatedly, so arbitrary recursion depth collapses', () => {
    expect(foldRecursivePath('root.children.children.children.type', truncated)).toBe('root.type')
  })

  test('is the identity outside a truncated branch', () => {
    expect(foldRecursivePath('root.type', truncated)).toBe('root.type')
    expect(foldRecursivePath('other.thing', truncated)).toBe('other.thing')
  })

  test('is the identity when nothing was truncated', () => {
    expect(foldRecursivePath('root.children.type', new Map())).toBe('root.children.type')
  })

  test('handles a root-level anchor without leaving a leading dot', () => {
    expect(foldRecursivePath('a.b.c', new Map([['a.b', '']]))).toBe('c')
  })
})

describe('validateYamlConfigCoherence — legal recursion vs real drift', () => {
  test('a legally recursive component tree is NOT reported', async () => {
    const check = await realCoherence()
    expect(
      check(
        'pages:\n' +
          '  - name: home\n' +
          '    path: /\n' +
          '    components:\n' +
          '      - type: container\n' +
          '        children:\n' +
          '          - type: heading\n' +
          '            content: Hello\n' +
          '            children:\n' +
          '              - type: text\n' +
          '                content: Deep\n'
      )
    ).toEqual([])
  })

  test('an INVALID key below `children` is still reported — at every depth', async () => {
    const check = await realCoherence()
    const issues = check(
      'pages:\n' +
        '  - name: home\n' +
        '    path: /\n' +
        '    components:\n' +
        '      - type: container\n' +
        '        children:\n' +
        '          - type: heading\n' +
        '            bogusNonsenseKey: x\n' +
        '            children:\n' +
        '              - type: text\n' +
        '                anotherBogusKey: y\n'
    )
    const reported = issues.map((i) => i.message)
    expect(reported).toHaveLength(2)
    expect(reported[0]).toContain('"pages.components.children.bogusNonsenseKey"')
    expect(reported[1]).toContain('"pages.components.children.children.anotherBogusKey"')
    expect(issues.every((i) => i.severity === 'warning')).toBe(true)
  })

  test('an invalid key at the NON-recursive depth is reported identically', async () => {
    // The fix removes an asymmetry; it must not introduce the mirror one.
    const check = await realCoherence()
    const issues = check(
      'pages:\n' +
        '  - name: home\n' +
        '    path: /\n' +
        '    components:\n' +
        '      - type: container\n' +
        '        bogusNonsenseKey: x\n'
    )
    expect(issues).toHaveLength(1)
    expect(issues[0]?.message).toContain('"pages.components.bogusNonsenseKey"')
  })
})

// ─── REGRESSION_MISSING_STEPS: fixme specs are exempt ─────────────
//
// The check demands, for every `@spec` ID in a file, a `test.step()` title in a
// sibling `@regression` test naming that ID. A `test.fixme()` spec describes
// behaviour that does not exist, so such a step could only assert something
// never built — the demand is unsatisfiable honestly. The same analyzer already
// takes this position for ZERO_ASSERTIONS, which exempts fixme specs from
// needing assertions of their own.
//
// Both directions are pinned deliberately, and the second is the load-bearing
// one: it proves the exemption keys off `.fixme` and nothing else, so this is a
// correctness filter rather than a suppression mechanism. A future refactor that
// turned it into one — an allowlist, a marker, a severity downgrade — would fail
// the un-fixmed case.

type ExemptionSpecKeyword = 'test' | 'test.fixme'

/** One `@spec` test; `keyword` decides whether it is implemented or fixme. */
const exemptionSpec = (id: string, keyword: ExemptionSpecKeyword): readonly string[] => [
  `  ${keyword}(`,
  `    '${id}: does a thing',`,
  "    { tag: ['@spec', '@domain:exemption'] },",
  '    async ({ page }) => {',
  '      // GIVEN a page',
  '      // WHEN it loads',
  '      // THEN it renders',
  "      await page.goto('/')",
  '      expect(1).toBe(1)',
  '    }',
  '  )',
  '',
]

/**
 * Build a spec file from `[id, keyword]` pairs, plus one `@regression` test
 * whose `test.step()` titles cover exactly `coveredIds`.
 */
const exemptionSpecFile = (
  specs: readonly (readonly [string, ExemptionSpecKeyword])[],
  coveredIds: readonly string[]
): string =>
  [
    "import { test, expect } from '@playwright/test'",
    '',
    "test.describe('Exemption fixture', () => {",
    ...specs.flatMap(([id, keyword]) => exemptionSpec(id, keyword)),
    '  test(',
    "    'APP-EXEMPT-REGRESSION: full workflow',",
    "    { tag: ['@regression', '@domain:exemption'] },",
    '    async ({ page }) => {',
    ...coveredIds.flatMap((id) => [
      `      await test.step('${id}: does a thing', async () => {`,
      "        await page.goto('/')",
      '        expect(1).toBe(1)',
      '      })',
    ]),
    '    }',
    '  )',
    '})',
    '',
  ].join('\n')

/** Write `source` to a throwaway `.spec.ts` and return the analyzer's issue codes. */
const analyzeThrowawaySpec = async (source: string, basename: string) => {
  const { mkdtemp, writeFile } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const root = trackScratch(await mkdtemp(join(tmpdir(), 'sovrium-regression-steps-')))
  const filePath = join(root, basename)
  await writeFile(filePath, source)
  return (await analyzeFile(filePath)).issues
}

const missingStepIssues = async (
  specs: readonly (readonly [string, ExemptionSpecKeyword])[],
  coveredIds: readonly string[]
) => {
  const issues = await analyzeThrowawaySpec(
    exemptionSpecFile(specs, coveredIds),
    'exemption.spec.ts'
  )
  return issues.filter((i) => i.code === 'REGRESSION_MISSING_STEPS')
}

describe('REGRESSION_MISSING_STEPS — fixme exemption', () => {
  test('a FIXME @spec with no regression step does NOT warn', async () => {
    const issues = await missingStepIssues(
      [
        ['APP-EXEMPT-001', 'test'],
        ['APP-EXEMPT-002', 'test.fixme'],
      ],
      ['APP-EXEMPT-001']
    )
    expect(issues).toEqual([])
  })

  test('the SAME spec un-fixmed DOES warn — the exemption is not a suppression', async () => {
    const issues = await missingStepIssues(
      [
        ['APP-EXEMPT-001', 'test'],
        ['APP-EXEMPT-002', 'test'],
      ],
      ['APP-EXEMPT-001']
    )
    expect(issues).toHaveLength(1)
    expect(issues[0]?.message).toContain('APP-EXEMPT-002')
  })

  test('the denominator counts only the implemented specs it actually checked', async () => {
    // Three specs authored, one of them fixme. The uncovered implemented spec
    // must report `1/2`, not `1/3` — a ratio over a set wider than the one
    // filtered would misreport how much of the file is really uncovered.
    const issues = await missingStepIssues(
      [
        ['APP-EXEMPT-001', 'test'],
        ['APP-EXEMPT-002', 'test'],
        ['APP-EXEMPT-003', 'test.fixme'],
      ],
      ['APP-EXEMPT-001']
    )
    expect(issues).toHaveLength(1)
    expect(issues[0]?.message).toContain('1/2 implemented @spec IDs')
  })

  test('a file whose specs are ALL fixme is still told it lacks a @regression test', async () => {
    // MISSING_REGRESSION deliberately does NOT share the exemption: it asks a
    // structural question an all-fixme file can answer honestly (a @regression
    // test may carry justified placeholder steps). Pinned so the narrow fix
    // above cannot silently widen into this sibling check.
    const issues = await analyzeThrowawaySpec(
      [
        "import { test, expect } from '@playwright/test'",
        '',
        "test.describe('All fixme fixture', () => {",
        ...exemptionSpec('APP-EXEMPT-001', 'test.fixme'),
        '})',
        '',
      ].join('\n'),
      'all-fixme.spec.ts'
    )
    expect(issues.map((i) => i.code)).toContain('MISSING_REGRESSION')
  })
})

// ─── updateAcceptanceCriteriaTables + Prettier ────────────────────
//
// `bun run progress --update-stories` must never touch the prose after a table.
// In a data-row group ending with `(?:\|[^\n]+\|\s*\n?)+`, `\s` matches newlines,
// so the LAST data row swallows the blank line that terminates the table. The
// following paragraph is then flush against it, and the formatter
// `updateUserStoryFiles` calls next reads the paragraph as table continuation and
// reflows the prose into `| ... |` rows.
//
// These tests therefore run the rewriter AND the same formatter call. Asserting
// on the rewriter alone would not see it: the corruption is in the interaction.

/**
 * Mirror of the production path in `updateUserStoryFiles`: rewrite, then
 * format with the repository formatter (bun fmt), as the markdown file it is.
 */
const rewriteAndFormat = async (
  content: string,
  passing: readonly string[] = [],
  fixme: readonly string[] = []
): Promise<string> => {
  const updated = updateAcceptanceCriteriaTables(content, new Set(fixme), new Set(passing))
  return formatText(updated, join(process.cwd(), 'docs/user-stories/fixture.md'))
}

const AC_TABLE = [
  '| Spec ID                    | Criterion                          | Status |',
  '| -------------------------- | ---------------------------------- | ------ |',
  '| API-AUTH-SCOPED-INVITE-001 | A granted role invites an end-user | [ ]    |',
  '| API-AUTH-SCOPED-INVITE-002 | The caller cannot invite ABOVE it  | [ ]    |',
].join('\n')

describe('updateAcceptanceCriteriaTables + Prettier', () => {
  test('the prose paragraph after an AC table survives as prose, not table rows', async () => {
    const content = [
      '### Acceptance Criteria',
      '',
      AC_TABLE,
      '',
      'Every criterion carries a **positive control in the same test**. The original',
      '`-002` ("an ungranted role is denied 404") was verified to **pass today** — it was',
      'satisfied by the blanket admin gate that denies every non-top role, so it could',
      'not distinguish "ungranted" from "not admin".',
      '',
    ].join('\n')

    const result = await rewriteAndFormat(content, ['API-AUTH-SCOPED-INVITE-001'])

    // The decisive assertion: no line of the paragraph became a table row.
    // Against the pre-fix code every one of these four lines came back as
    // `| Every criterion carries ... |`.
    for (const fragment of [
      'Every criterion carries',
      'was verified to',
      'satisfied by the blanket admin gate',
      'not distinguish',
    ]) {
      const line = result.split('\n').find((l) => l.includes(fragment))
      expect(line).toBeDefined()
      expect(line?.trimStart().startsWith('|')).toBe(false)
    }

    // And the blank line that separates them is still there.
    expect(result).toContain('| [ ]    |\n\nEvery criterion carries')

    // The rewrite itself still happened. Column padding belongs to Prettier,
    // so this assertion is deliberately padding-agnostic.
    expect(result).toMatch(
      /\| API-AUTH-SCOPED-INVITE-001\s+\| A granted role invites an end-user\s+\| ✅\s+\|/
    )
  })

  test('two blank-line-separated AC tables are not merged into one', async () => {
    // Same greed, second symptom: `\s*` crossed the blank line between two
    // adjacent tables, so the second table's rows were absorbed into the first
    // and its header + separator were dropped from the output.
    const content = [
      AC_TABLE,
      '',
      '| Spec ID           | Criterion    | Status |',
      '| ----------------- | ------------ | ------ |',
      '| API-OTHER-AAA-001 | Second table | [ ]    |',
      '',
    ].join('\n')

    const result = await rewriteAndFormat(content)

    // The blank line between the two tables is the whole assertion. Counting
    // header rows would NOT discriminate: against the pre-fix code both header
    // lines still appear in the output — the second one demoted to a data row
    // of the first table, its separator row alongside it. Only the blank line
    // tells the two tables apart.
    expect(result).toMatch(/\| \[ \]\s+\|\n\n\| Spec ID/)
    expect(result).toContain('Second table')
  })

  test('a fenced code block after an AC table is NOT at risk (scope pin)', async () => {
    // Honest label: this passes against the pre-fix code too. A fence is
    // self-delimiting, so even though the blank line was eaten there as well,
    // Prettier re-inserts it and no content is lost. Kept to record where the
    // blast radius ends — prose paragraphs and adjacent tables, not fences.
    const content = [
      AC_TABLE,
      '',
      '```ts',
      'canInvite: Schema.optional(Schema.Boolean)',
      '```',
      '',
    ].join('\n')

    const result = await rewriteAndFormat(content)

    expect(result).toContain('```ts')
    expect(result).toContain('canInvite: Schema.optional(Schema.Boolean)')
  })

  test('statuses are still rewritten from the spec sets', async () => {
    // Pins the behaviour the narrow regex change must NOT alter.
    const result = await rewriteAndFormat(
      [AC_TABLE, ''].join('\n'),
      ['API-AUTH-SCOPED-INVITE-001'],
      ['API-AUTH-SCOPED-INVITE-002']
    )

    expect(result).toMatch(/\| API-AUTH-SCOPED-INVITE-001\s+\|[^|]+\| ✅\s+\|/)
    expect(result).toMatch(/\| API-AUTH-SCOPED-INVITE-002\s+\|[^|]+\| ⏳\s+\|/)
  })
})

// ─── validateACGranularity — the single-story suppression ──────────
//
// Context: AC_HIGH_CAP (>30) advises "consider splitting". For a file holding
// exactly ONE story that advice cannot be taken as written, because
// `deriveExpectedSpecPath` branches on the file's story COUNT: at <= 1 story a
// US maps to `specs/{path}.spec.ts`, at 2+ to `specs/{path}/{slug}.spec.ts`.
// Splitting in-file therefore relocates the RETAINED story's expected spec
// path, orphaning the real spec file, and turning one warning into several.
//
// Strict sums warnings only, and this same branch emits a SUGGESTION rather
// than a warning — see the severity test below.

/** Build a story section with `acCount` synthetic AC IDs. */
const storyWithACs = (id: string, acCount: number) => ({
  id,
  title: `${id}: synthetic`,
  lineNumber: 1,
  hasAsA: true,
  hasIWantTo: true,
  hasSoThat: true,
  hasAcceptanceCriteria: true,
  hasImplementationReferences: true,
  specIds: Array.from({ length: acCount }, (_, i) => `CLI-X-${String(i + 1).padStart(3, '0')}`),
  deferredSpecIds: [],
  schemaRefs: [],
  specFileRefs: [],
})

/** Build a validation file fixture from per-story AC counts. */
const usFile = (relativePath: string, acCounts: readonly number[]): UserStoryFileValidation => ({
  path: `docs/user-stories/${relativePath}`,
  relativePath,
  hasH1: true,
  hasFeatureArea: true,
  stories: acCounts.map((n, i) => storyWithACs(`US-SYNTHETIC-${i + 1}`, n)),
  issues: [],
  rawContent: '',
})

const highCapFindings = (file: UserStoryFileValidation) =>
  validateACGranularity([file]).filter((i) => i.message.includes('(>30), consider splitting'))

describe('validateACGranularity — AC_HIGH_CAP suppression for single-story files', () => {
  test('does NOT fire when the over-cap story is the only story in its file', () => {
    // The US-CLI-CONFIG-VALIDATION shape: 31 ACs, sole story. Splitting it
    // in-file would move its own expected spec path, so the advice is not
    // actionable and must not gate --strict.
    expect(highCapFindings(usFile('as-developer/cli/config-validation.md', [31]))).toHaveLength(0)
  })

  test('DOES fire when the over-cap story shares its file with others', () => {
    // The US-TABLES-VIEWS-API-ACCESS shape: a split here stays inside the
    // `specs/{path}/{slug}.spec.ts` branch and is path-stable, so the advice
    // is coherent and the signal is kept. This is the assertion that stops
    // the guard from being widened into a blanket disable of the cap.
    const findings = highCapFindings(usFile('as-developer/tables/views.md', [32, 4, 4]))

    expect(findings).toHaveLength(1)
    expect(findings[0]?.message).toContain('has 32 ACs (>30), consider splitting')
  })

  test('the AC_HIGH_CAP finding is a SUGGESTION, so it cannot gate --strict', () => {
    // A suggestion, not a warning. In a file of many stories
    // (US-PAGES-DATA-COMPONENTS-DATA-TABLE-001), each `## US-` title slugs onto
    // its OWN spec file via `deriveExpectedSpecPath`, so splitting the story
    // demands a second spec file that does not exist and fragments the collective
    // regression coverage of a 4,000-line spec. The advice stays visible; it does
    // not gate.
    const findings = highCapFindings(usFile('as-developer/pages/data-table.md', [39, 4, 4]))

    expect(findings).toHaveLength(1)
    expect(findings[0]?.severity).toBe('suggestion')
  })

  test('a single-story file at or below the cap is unaffected either way', () => {
    // Guards against the suppression being read as "single-story files are
    // exempt from AC checks" — at 30 there was never a finding to suppress.
    expect(highCapFindings(usFile('as-developer/cli/config-validation.md', [30]))).toHaveLength(0)
  })

  test('AC_EXTREME_CAP still fires for a single-story file', () => {
    // The guard is deliberately scoped to AC_HIGH_CAP. At >50 ACs the smell is
    // severe enough to force a human decision, and the path-stable remedies
    // (a cross-FILE split, or a SPEC_FILE_OVERRIDES entry) remain available.
    const issues = validateACGranularity([usFile('as-developer/cli/config-validation.md', [51])])
    const extreme = issues.filter((i) => i.message.includes('strongly consider splitting'))

    expect(extreme).toHaveLength(1)
    expect(extreme[0]?.severity).toBe('warning')
  })
})

describe('idempotence — the report is a pure function of the tree', () => {
  // `bun run progress` regenerates SPEC-PROGRESS.md on every run. With the wall
  // clock in it, an unchanged tree would produce a different file every run, and
  // a REAL change would be invisible in the noise.
  //
  // These two guards are source- and artifact-level rather than a second
  // pipeline run: running the analysis twice inside a unit test would cost
  // minutes and would not be more convincing than asserting that no clock
  // reaches the render at all.
  const source = readFileSync(join(import.meta.dir, 'check-progress.ts'), 'utf8')

  const codeLines = source
    .split('\n')
    .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
    .join('\n')

  test('no wall-clock expression survives outside the documented git anchor', () => {
    const clocks = [...codeLines.matchAll(/new Date\(\)|Date\.now\(\)/g)].map((m) => m[0])
    // The single permitted survivor is the empty-history fallback in
    // `Date.now()` form, guarded by `commits[0] ? … : …`. It feeds figures the
    // terminal prints and the Markdown never holds.
    expect(clocks).toEqual(['Date.now()'])
  })

  test('the committed report carries nothing of the git history', () => {
    // A date or a commit would make one tree give one file on this history and
    // another on a shallow clone, or on a history that has just begun.
    const report = readFileSync(join(import.meta.dir, '..', '..', 'SPEC-PROGRESS.md'), 'utf8')
    expect(report).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/)
    expect(report.match(/\| *\d{4}-\d{2}-\d{2}[ \d:]*\|/g)).toBeNull()
    expect(report.match(/`[0-9a-f]{7,40}`/g)).toBeNull()
  })
})

// ─── findNonSequentialSpecIds — the prefix-family grouping ─────────
//
// The trailing three digits alone would make the boundary between two
// interleaved families in one file read as an ordinal gap. Sequence is a
// property of a FAMILY (`<FAMILY>-<NNN>`), never of a file.

describe('findNonSequentialSpecIds', () => {
  test('two interleaved families in one file produce NO finding', () => {
    // The `specs/app/analytics/collect.spec.ts` shape: each family is dense, but
    // a scan by position would see 014 → 001 at the boundary and report a gap.
    expect(
      findNonSequentialSpecIds([
        'API-ANALYTICS-COLLECT-012',
        'API-ANALYTICS-COLLECT-013',
        'API-ANALYTICS-COLLECT-014',
        'APP-ANALYTICS-COLLECT-PAGE-VIEWS-SQLITE-001',
        'APP-ANALYTICS-COLLECT-PAGE-VIEWS-SQLITE-002',
      ])
    ).toBeNull()
  })

  test('a genuine hole INSIDE one family is reported, and names that family', () => {
    const found = findNonSequentialSpecIds([
      'API-TABLES-RECORDS-001',
      'API-TABLES-RECORDS-002',
      'API-TABLES-RECORDS-007',
    ])

    expect(found).toEqual({
      family: 'API-TABLES-RECORDS',
      previousId: 'API-TABLES-RECORDS-002',
      currentId: 'API-TABLES-RECORDS-007',
    })
  })

  test('a hole in the SECOND family is still found once the first is dense', () => {
    // Guards the grouping against short-circuiting on the first family only.
    expect(
      findNonSequentialSpecIds([
        'API-X-001',
        'APP-Y-001',
        'API-X-002',
        'APP-Y-005', // the hole, in a family that is not the first seen
      ])
    ).toEqual({ family: 'APP-Y', previousId: 'APP-Y-001', currentId: 'APP-Y-005' })
  })

  test('a family shared across files still reports its gap — the documented intent', () => {
    // When one family is split across sibling spec files, the half living here
    // skips ordinals. The message has always called that out in its own text
    // ("expected when IDs are shared across files"), and the finding is kept:
    // it is a suggestion, and suppressing it would need a cross-file ID index
    // this per-file check does not have.
    expect(findNonSequentialSpecIds(['API-SHARED-003', 'API-SHARED-009'])).toEqual({
      family: 'API-SHARED',
      previousId: 'API-SHARED-003',
      currentId: 'API-SHARED-009',
    })
  })

  test('a family that does not start at 001 is not itself a gap', () => {
    // Only the distance BETWEEN consecutive IDs is checked — a file holding the
    // tail of a family has always been fine, and stays fine.
    expect(findNonSequentialSpecIds(['API-TAIL-021', 'API-TAIL-022'])).toBeNull()
  })

  test('out-of-order ordinals inside a family are reported in file order', () => {
    // Deliberately NOT sorted first: 003 before 001 is a real authoring defect.
    expect(findNonSequentialSpecIds(['API-Z-003', 'API-Z-001', 'API-Z-002'])).toEqual({
      family: 'API-Z',
      previousId: 'API-Z-003',
      currentId: 'API-Z-001',
    })
  })

  test('one ID, or none, can never produce a finding', () => {
    expect(findNonSequentialSpecIds([])).toBeNull()
    expect(findNonSequentialSpecIds(['API-SOLO-004'])).toBeNull()
  })

  test('an ID with no trailing three-digit ordinal is skipped, not read as 0', () => {
    // The old code mapped such an ID to ordinal 0, which then collided with a
    // real `-000` and manufactured a gap against its neighbour.
    expect(findNonSequentialSpecIds(['API-ODD-ONE', 'API-ODD-001', 'API-ODD-002'])).toBeNull()
  })
})

describe('template-apps user stories', () => {
  test('templateStorySlug recognises <slug>/stories.md and nothing else', () => {
    expect(templateStorySlug('template-apps/crm/stories.md')).toBe('crm')
    expect(templateStorySlug('template-apps/knowledge-base/stories.md')).toBe('knowledge-base')
    expect(templateStorySlug('template-apps/crm/design/BRAND.md')).toBeUndefined()
    expect(templateStorySlug('template-apps/stories.md')).toBeUndefined()
    expect(templateStorySlug('as-developer/cli/stories.md')).toBeUndefined()
  })

  test('everything else under template-apps/ is design material, not a story file', () => {
    expect(isTemplateAppsNonStoryFile('template-apps/crm/design/BRAND.md')).toBe(true)
    expect(isTemplateAppsNonStoryFile('template-apps/canvas/notes.md')).toBe(true)
    expect(isTemplateAppsNonStoryFile('template-apps/crm/stories.md')).toBe(false)
    expect(isTemplateAppsNonStoryFile('as-developer/cli/init-command.md')).toBe(false)
  })

  test('findUserStoryFiles keeps a template stories.md and skips its design files', async () => {
    const root = trackScratch(mkdtempSync(join(tmpdir(), 'sovrium-us-templates-')))
    mkdirSync(join(root, 'template-apps/crm/design'), { recursive: true })
    mkdirSync(join(root, 'as-developer/cli'), { recursive: true })
    writeFileSync(join(root, 'template-apps/crm/stories.md'), '# CRM')
    writeFileSync(join(root, 'template-apps/crm/design/BRAND.md'), '# Brand')
    writeFileSync(join(root, 'as-developer/cli/init-command.md'), '# Init')
    const found = (await findUserStoryFiles(root)).map((f) => f.slice(root.length + 1))
    expect(found).toEqual(['as-developer/cli/init-command.md', 'template-apps/crm/stories.md'])
  })

  test('template stories map under specs/templates/<slug>/', () => {
    expect(
      deriveExpectedSpecPath(
        'template-apps/crm/stories.md',
        { id: 'US-TEMPLATE-CRM-001', title: 'Pipeline board' },
        4
      )
    ).toBe('specs/templates/crm/pipeline-board.spec.ts')
    // One story: the single spec per template, specs/templates/<slug>/<slug>.spec.ts.
    expect(
      deriveExpectedSpecPath(
        'template-apps/crm/stories.md',
        { id: 'US-TEMPLATE-CRM-001', title: 'Boot and seed' },
        1
      )
    ).toBe('specs/templates/crm/crm.spec.ts')
    // The persona rule is untouched.
    expect(
      deriveExpectedSpecPath(
        'as-developer/cli/init-command.md',
        { id: 'US-CLI-INIT', title: 'x' },
        1
      )
    ).toBe('specs/cli/init-command.spec.ts')
  })

  test('template story ids are US-TEMPLATE-<SLUG>-NNN', () => {
    const file = (ids: readonly string[]) =>
      ({
        relativePath: 'template-apps/crm/stories.md',
        stories: ids.map((id, i) => ({ id, lineNumber: i + 1 })),
      }) as unknown as Parameters<typeof validateUSIdConsistency>[0][number]
    expect(validateUSIdConsistency([file(['US-TEMPLATE-CRM-001', 'US-TEMPLATE-CRM-002'])])).toEqual(
      []
    )
    const issues = validateUSIdConsistency([
      file(['US-TEMPLATE-APPS-CRM-STORIES-001', 'US-TEMPLATE-CRM-1']),
    ])
    expect(issues.map((i) => i.message)).toEqual([
      'US ID "US-TEMPLATE-APPS-CRM-STORIES-001" does not match file path. Expected: US-TEMPLATE-CRM-NNN',
      'US ID "US-TEMPLATE-CRM-1" does not match file path. Expected: US-TEMPLATE-CRM-NNN',
    ])
  })
})

// Every persona folder is stripped before the id and the spec path are
// derived; one left on would ask its stories for `US-AS-BUSINESS-OWNER-…` ids.
const personaStoryFile = (relativePath: string, ids: readonly string[]) =>
  ({
    relativePath,
    stories: ids.map((id, i) => ({ id, lineNumber: i + 1 })),
  }) as unknown as Parameters<typeof validateUSIdConsistency>[0][number]

describe('persona folders', () => {
  test.each([
    ['as-developer/cli/init-command.md', 'US-CLI-INIT-COMMAND'],
    ['as-end-user/account/profile.md', 'US-ACCOUNT-PROFILE'],
    ['as-business-admin/admin/console/forms.md', 'US-ADMIN-CONSOLE-FORMS'],
    ['as-business-owner/desktop/use-mode.md', 'US-DESKTOP-USE-MODE'],
  ])('a single story under %s is %s', (relativePath, id) => {
    expect(validateUSIdConsistency([personaStoryFile(relativePath, [id])])).toEqual([])
  })

  test('a business-owner file with several stories takes the -NNN suffix', () => {
    expect(
      validateUSIdConsistency([
        personaStoryFile('as-business-owner/desktop/start-project.md', [
          'US-DESKTOP-START-PROJECT-001',
          'US-DESKTOP-START-PROJECT-002',
        ]),
      ])
    ).toEqual([])
  })

  test('the persona folder is never part of the expected id', () => {
    const issues = validateUSIdConsistency([
      personaStoryFile('as-business-owner/desktop/use-mode.md', [
        'US-AS-BUSINESS-OWNER-DESKTOP-USE-MODE',
      ]),
    ])
    expect(issues.map((i) => i.message)).toEqual([
      'US ID "US-AS-BUSINESS-OWNER-DESKTOP-USE-MODE" does not match file path. Expected: US-DESKTOP-USE-MODE',
    ])
  })

  test('a business-owner story maps under specs/ without its persona folder', () => {
    expect(
      deriveExpectedSpecPath(
        'as-business-owner/desktop/use-mode.md',
        { id: 'US-DESKTOP-USE-MODE', title: 'Use my app every day' },
        1
      )
    ).toBe('specs/desktop/use-mode.spec.ts')
    expect(
      deriveExpectedSpecPath(
        'as-business-owner/desktop/start-project.md',
        { id: 'US-DESKTOP-START-PROJECT-002', title: 'Start from a ready-made app' },
        3
      )
    ).toBe('specs/desktop/start-project/start-from-a-ready-made-app.spec.ts')
  })
})

// ─── ZERO_ASSERTIONS: every entry point Playwright's expect ships ─────
//
// A test may assert ONLY through `expect.poll(...)`, which the formatter writes
// as `await expect\n  .poll(...)`: a pattern of `expect` then `(` would read it
// as a zero-assertion test.
// Each asserting entry point in the `Expect` type of
// `node_modules/playwright/types/test.d.ts` is pinned here, in both spellings,
// and so is each member of that type that must NOT count.

describe('hasAssertionCall', () => {
  test.each([
    ['plain call', 'expect(value).toBe(1)'],
    ['soft', 'expect.soft(value).toBe(1)'],
    ['poll', 'await expect.poll(() => read()).toBe(1)'],
    ['configure', "await expect.configure({ timeout: 10_000 })(page.getByText('x')).toBeVisible()"],
    [
      'poll across a line break (Prettier)',
      'await expect\n  .poll(async () => read())\n  .toBe(1)',
    ],
    ['soft across a line break', 'expect\n  .soft(value)\n  .toBe(1)'],
    ['configure across a line break', 'expect\n  .configure({ soft: true })(value).toBe(1)'],
    ['a fixture helper that asserts internally', 'await expect401Unauthorized(response)'],
  ] as const)('counts %s', (_label, body) => {
    expect(hasAssertionCall(body)).toBe(true)
  })

  test.each([
    ['no expect at all', "await page.goto('/')"],
    ['expect.extend, which only defines matchers', 'expect.extend({ toBeThing })'],
    ['expect.getState', 'const state = expect.getState()'],
    ['an asymmetric matcher on its own', 'const m = expect.objectContaining({ a: 1 })'],
    ['expect.any on its own', 'const m = expect.any(String)'],
    ['the word in an identifier', 'const expected = 1; unexpected(2)'],
  ] as const)('does not count %s', (_label, body) => {
    expect(hasAssertionCall(body)).toBe(false)
  })
})

/** Run the analyzer over a one-test spec whose assertion lines are `assertion`, keeping ZERO_ASSERTIONS. */
const zeroAssertionIssues = async (assertion: readonly string[]) =>
  (
    await analyzeThrowawaySpec(
      [
        "import { test, expect } from '@playwright/test'",
        '',
        "test.describe('Assertion fixture', () => {",
        '  test(',
        "    'APP-ASSERT-001: polls until the row lands',",
        "    { tag: ['@spec', '@domain:assert'] },",
        '    async ({ page }) => {',
        '      // GIVEN a page',
        "      await page.goto('/')",
        '      // WHEN it loads',
        '      // THEN the row lands',
        ...assertion,
        '    }',
        '  )',
        '})',
        '',
      ].join('\n'),
      'assert.spec.ts'
    )
  ).filter((i) => i.code === 'ZERO_ASSERTIONS')

describe('ZERO_ASSERTIONS — analyzeFile end to end', () => {
  test('a spec asserting only through a line-broken expect.poll is not a false green', async () => {
    expect(
      await zeroAssertionIssues([
        '      await expect',
        '        .poll(async () => page.title())',
        "        .toBe('Home')",
      ])
    ).toEqual([])
  })

  test('the same spec with the poll removed IS flagged — the check still fires', async () => {
    expect(await zeroAssertionIssues(['      await page.title()'])).toHaveLength(1)
  })
})

describe('MISSING_TAG — analyzeFile end to end on a nested template literal', () => {
  test('a tagged test whose body nests a template literal is not reported untagged', async () => {
    const issues = await analyzeThrowawaySpec(
      [
        "import { test, expect } from '@playwright/test'",
        '',
        "test.describe('Nested template fixture', () => {",
        '  test(',
        "    'APP-NESTED-001: the favicon answers',",
        "    { tag: ['@spec', '@domain:nested'] },",
        '    async ({ page }) => {',
        '      // GIVEN a page',
        "      const icon = 'favicon.ico'",
        '      // WHEN it is fetched',
        '      const response = await page.request.get(`${url()}${pathOf(icon, `${url()}/`)}`)',
        '      // THEN it answers',
        '      expect(response.status()).toBe(200)',
        '    }',
        '  )',
        '})',
        '',
      ].join('\n'),
      'nested.spec.ts'
    )
    expect(issues.filter((i) => i.code === 'MISSING_TAG')).toEqual([])
  })
})
