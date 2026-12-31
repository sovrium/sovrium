/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/* eslint-disable max-lines -- Self-contained utility script */

/**
 * Content Quality Analyzer (Tier 2)
 *
 * Analyzes E2E test files (.spec.ts) and user story files (.md) for content
 * quality, then generates a SPEC-PROGRESS.md report as the single source of
 * truth for test coverage and specification review.
 *
 * Two-tier architecture:
 * - Tier 1: `bun run quality` — Code quality (format, lint, types, tests, coverage, e2e)
 * - Tier 2: `bun run progress` — Content quality + reporting (this script)
 * - Both:   `bun run check:all` — quality && progress --strict
 *
 * Spec quality checks:
 * - Test naming conventions and descriptiveness
 * - Spec IDs (APP-*, API-*, STATIC-*, etc.)
 * - GIVEN/WHEN/THEN structure in comments
 * - Test organization (@spec vs @regression tags)
 * - Duplicate spec ID detection
 *
 * User story quality checks:
 * - H1 title and Feature Area metadata
 * - User story structure (As a / I want to / so that)
 * - Acceptance Criteria table with 4 columns
 * - AC/US ID format validation
 * - Implementation References section
 * - Schema/Spec file references exist on disk
 * - Spec IDs in AC tables match actual spec files
 * - No duplicate US/AC IDs
 *
 * Usage:
 *   bun run scripts/progress/check-progress.ts [options]
 *
 * Options:
 *   --filter=pattern     Filter files by regex pattern
 *   --fixme              Show list of fixme tests for prioritization
 *   --fix                Auto-fix header count mismatches
 *   --no-error           Don't exit with error code on quality issues
 *   --skip-stories       Skip user story validation (includes US↔Spec mapping)
 *   --skip-schema        Skip schema structure validation (does NOT skip US↔Spec mapping)
 *   --skip-anti-enumeration  Skip S1 anti-enumeration check (authenticated 403 detection)
 *   --strict             Exit 1 if any quality issues found
 *   --verify-progress    Cross-reference with GitHub PRs/issues
 *   --update-stories     Update user story files with test status
 *   --refreeze-docs-coverage  Move the docs-coverage ratchet UP to today's count
 *   --refreeze-regression-split  Shrink the regression-split baseline to today (never grows it)
 *   --sync-criteria      Also rewrite Criterion cells whose asserted HTTP status
 *                        contradicts their test's title (the hard-error set)
 *   --sync-criteria-all  As above, plus low-overlap rows (large diff — review it)
 *
 * Examples:
 *   bun run progress                       # Full content analysis
 *   bun run progress --skip-stories        # Skip user story validation
 *   bun run progress --skip-schema         # Skip schema structure validation
 *   bun run progress --filter=version      # Analyze only version specs
 *   bun run progress --fixme               # Show fixme tests to implement next
 *   bun run progress --update-stories      # Update user stories with test status
 *   bun run progress --sync-criteria       # Reconcile contradicting Criterion cells
 *   bun run progress --strict              # Fail on errors + warnings (not suggestions)
 */

import { readdir, readFile, writeFile, unlink, access, stat } from 'node:fs/promises'
import { join, relative, basename, dirname } from 'node:path'
import {
  type CliLine,
  inflect,
  printJournal,
  printJournalError,
  printJournalWarning,
  printStderr,
} from '@/infrastructure/logging/cli-output'
import * as apiSchemas from '../../src/domain/models/api'
import { generateAppJsonSchema } from '../../src/domain/models/app/app-json-schema'
import { containsRef } from '../drift/check-docs-config-fences'
import { formatText } from '../lib/format'
import { toolBanner } from '../lib/tool-output'
import {
  AC_TABLE_ROW_PATTERN,
  TEST_FIXME_TITLE_PATTERN,
  TEST_TITLE_PATTERN,
  splitMarkdownTableCells as splitCells,
} from '../lib/user-story-criteria'
import { stripPersonaFolder } from '../lib/user-story-personas'
import {
  readApiSchemaTree,
  validateApiSchemaRootFiles,
  validateApiSchemaTree,
} from './api-schema-structure'
import { findCallEnd } from './call-end-lexer'
import { compilePrioritiesSafe } from './compile-priorities'
import { DESKTOP_BUNDLE_SPEC_FILES, sidecarTestsFor } from './desktop-bundle-specs'
import {
  MIN_STORIES_WALKED,
  analyseStoryCoverage,
  citedRegression,
  documentedCell,
  formatStoryCoverageCensus,
  readStoryCoverageBaseline,
  writeStoryCoverageBaseline,
} from './docs-coverage'
import { parseFeaturesMd, updateFeaturesMd } from './features-parser'
import {
  classifyStoryValidationFailure,
  progressExitCode,
  refuseUnknownProgressFlags,
} from './progress-cli'
import {
  buildRegressionIdIndex,
  isRegressionId,
  regressionStepIds,
  stepTitlesCoverSpecId,
} from './regression-call-sites'
import {
  readSplitBaseline,
  refreezeSplitBaseline,
  runRegressionSplitCensus,
} from './regression-split-census'
import { appSchemaPaths, foldRecursivePath, schemaRefOf } from './schema-paths'
import { calculateSpecPriority, reloadGeneratedConfig } from './schema-priority-calculator'
import type { StoryCoverage } from './docs-coverage'

/**
 * The journal seam for this file (terminal-language.md §13).
 *
 * `check-progress.ts` reports one long sequential run, and every line of it
 * belongs to whichever check is currently speaking. Threading a tag through
 * ~170 call sites would be noise, so the tag is a cursor: each section opens by
 * naming itself, and every line until the next section carries that tag.
 *
 * A mutable module-level is the honest shape here — the flow IS sequential and
 * single-fibred, and `eslint/scripts.config.ts` turns `functional/no-let` off
 * for exactly this kind of build-time script. It would be wrong in the
 * concurrent world `check-drift.ts` lives in, which is why that file passes its
 * tag explicitly instead.
 */
let journalTag = 'progress'

/** Name the check that is speaking; every later line carries this tag. */
const withTag = (tag: string): void => {
  journalTag = tag
}

/**
 * One journal line under the current tag.
 *
 * An empty string writes NOTHING — `formatJournalEntries` drops blank rows and
 * the printer skips an entry with no rows — so the ~29 `say('')`
 * spacers this replaced simply vanish, which is what T40 wants (a journal has
 * no blank lines) without 29 deletions to review.
 */
const say = (text: string): void => printJournal(journalTag, text)

/** A `Warning:` journal line under the current tag (T41). */
const sayWarning = (text: string): void => printJournalWarning(journalTag, text)

/** An `Error:` journal line under the current tag (T41), on stderr (T31). */
const sayError = (text: string): void => printJournalError(journalTag, text)

/**
 * The closing banner's blocks, collected during the run and rendered once at
 * the end — the same shape `bun run quality` closes with.
 */
let progressSummary: CliLine[][] = []

/**
 * What the run PRODUCED, as `→` rows (T9). Relative, because an absolute path
 * in a banner is a wall of prefix the reader already knows.
 */
let progressLocators: readonly string[] = []

// =============================================================================
// Types
// =============================================================================

/** One `test(...)` / `test.fixme(...)` parsed out of a spec file. */
export interface SpecTest {
  id: string | null
  name: string
  tag: '@spec' | '@regression' | null
  domain: string | null
  hasGiven: boolean
  hasWhen: boolean
  hasThen: boolean
  lineNumber: number
  isFixme: boolean
  rawContent: string
}

/** One parsed `*.spec.ts` file. */
export interface SpecFile {
  path: string
  relativePath: string
  feature: string
  tests: SpecTest[]
  issues: QualityIssue[]
  metadata: {
    hasDescribe: boolean
    describeLabel: string | null
    totalTests: number
    specTests: number
    regressionTests: number
    fixmeTests: number
    passingTests: number
  }
}

interface QualityIssue {
  type: 'error' | 'warning' | 'suggestion'
  code: string
  message: string
  line?: number
  testId?: string
}

/**
 * The single registry of spec-quality issue codes.
 *
 * WHY IT EXISTS
 * -------------
 * With a code as an inline string literal at each `issues.push(...)` site,
 * three things would go wrong:
 *
 *   1. A code with no entry in the display map would silently fall through to
 *      the `'Other'` bucket, which nobody reads.
 *   2. There would be nowhere to answer "which codes are candidates for
 *      promotion to `error`?" without grepping every push site.
 *   3. Nothing would fail when a new code is added and forgotten.
 *
 * `severity` records the severity the code is pushed with. It is
 * documentation, not a source the push sites read.
 *
 * `promotable` marks codes whose finding is a hard defect rather than a style
 * nit, i.e. the shortlist for a blocking gate.
 *
 * That gate is the `Spec content quality` step of the `static` job in
 * `.github/workflows/ci.yml`: plain `bun run progress` on every pull
 * request, with neither `--no-error` nor `--strict`. So an `error` severity
 * here blocks a merge, and promoting a code from `warning` to `error` is a
 * live decision rather than a symbolic one — measure the finding count first,
 * because a family with a standing backlog turns the gate permanently red,
 * which is worse than no gate.
 *
 * `--strict` additionally fails on WARNINGS. Its one caller is `check:all` in
 * package.json, which the workflow does not invoke.
 */
const SPEC_ISSUE_REGISTRY = {
  AC_TEST_LOW_OVERLAP: { label: 'Criterion Drift', severity: 'warning', promotable: false },
  AC_TEST_STATUS_CONFLICT: { label: 'Criterion Drift', severity: 'error', promotable: true },
  DUPLICATE_SPEC_ID: { label: 'Test Identity', severity: 'error', promotable: true },
  EMPTY_FIXME: { label: 'Test Structure', severity: 'warning', promotable: false },
  MISSING_DOMAIN_TAG: { label: 'Test Identity', severity: 'warning', promotable: false },
  MISSING_GIVEN: { label: 'Test Structure', severity: 'warning', promotable: false },
  MISSING_REGRESSION: { label: 'Regression Coverage', severity: 'warning', promotable: false },
  MISSING_SPEC_ID: { label: 'Test Identity', severity: 'error', promotable: true },
  MISSING_TAG: { label: 'Test Identity', severity: 'error', promotable: true },
  MISSING_THEN: { label: 'Test Structure', severity: 'warning', promotable: false },
  MISSING_WHEN: { label: 'Test Structure', severity: 'warning', promotable: false },
  NON_SEQUENTIAL_IDS: { label: 'Spec Sequencing', severity: 'warning', promotable: false },
  // Every IMPLEMENTED @spec ID must be named by a `test.step()` title in one of
  // the file's @regression tests. `test.fixme()` specs are exempt by design: a
  // step naming an unimplemented ID could only assert behaviour that does not
  // exist, which is not a step anyone can write honestly. The exemption is
  // structural, not an allowlist — removing `.fixme` re-arms the check for that
  // ID immediately. Its sibling MISSING_REGRESSION deliberately does NOT share
  // the exemption; see the comment at its emission site.
  REGRESSION_MISSING_STEPS: {
    label: 'Regression Coverage',
    severity: 'warning',
    promotable: true,
  },
  SHORT_TEST_NAME: { label: 'Test Identity', severity: 'warning', promotable: false },
  TODO_IN_TEST: { label: 'Test Structure', severity: 'warning', promotable: false },
  VAGUE_TEST_NAME: { label: 'Test Identity', severity: 'warning', promotable: false },
  VALIDATION_ERROR: { label: 'Analyzer Failure', severity: 'error', promotable: true },
  // A test that asserts NOTHING is the purest false green in the suite: it is
  // counted as authored, reports ✅ against its acceptance criterion, and
  // verifies nothing. Its sibling — a test that asserts something that cannot
  // FAIL — is caught by `sovrium/no-vacuous-assertion`, not here.
  ZERO_ASSERTIONS: { label: 'False Green', severity: 'warning', promotable: true },
} as const satisfies Record<
  string,
  { label: string; severity: QualityIssue['type']; promotable: boolean }
>

/**
 * Report when an issue carries a code the registry does not know.
 *
 * The point is that an unregistered code is INVISIBLE rather than wrong: it
 * buckets into `'Other'` and reads as a rounding error. Surfacing it loudly on
 * stderr is the only way a forgotten registration is noticed at all.
 */
const warnUnregisteredCodes = (issues: readonly QualityIssue[]): void => {
  const unknown = [...new Set(issues.map((i) => i.code))].filter(
    (code) => !(code in SPEC_ISSUE_REGISTRY)
  )
  if (unknown.length > 0) {
    printStderr(
      `\n⚠️  check-progress: issue code(s) missing from SPEC_ISSUE_REGISTRY: ${unknown.join(', ')}\n` +
        '   An unregistered code silently buckets into "Other" and reads as noise. Register it.\n'
    )
  }
}

/**
 * Every `test.step('…')` TITLE in a chunk of spec source.
 *
 * WHY A TITLE MATCH AND NOT `content.includes(id)`
 * ------------------------------------------------
 * A `//` comment mentioning the ID would satisfy a search of the raw source
 * text, so "this criterion is covered by a regression step" could be
 * established by writing the ID in a comment.
 *
 * Scoped to `test.step(` call titles, skipping any match that sits after a `//`
 * on its line, so a commented-out step does not count either. Template literals
 * are matched, but an INTERPOLATED title cannot be resolved statically; such a
 * title is invisible here and reports as missing, which is the safe direction.
 */
export const extractRegressionStepTitles = (source: string): readonly string[] => {
  const titles: string[] = []
  const pattern = /\btest\.step\(\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1/g
  for (const line of source.split('\n')) {
    const commentAt = line.indexOf('//')
    pattern.lastIndex = 0
    let match: RegExpExecArray | null
    while ((match = pattern.exec(line)) !== null) {
      if (commentAt !== -1 && match.index > commentAt) continue
      const title = match[2]
      if (title !== undefined) titles.push(title)
    }
  }
  return titles
}

/**
 * What `SPEC-PROGRESS.md` is written from: the tree, and nothing of the git
 * history. One tree then gives one file, on a full clone, a shallow one or a
 * history that has just begun, whatever the day.
 */
interface SpecState {
  summary: {
    totalFiles: number
    totalTests: number
    totalSpecs: number
    totalRegressions: number
    totalFixme: number
    totalPassing: number
    qualityScore: number
    duplicateSpecIds: number
    orphanedSpecIds: number
    issuesByType: {
      errors: number
      warnings: number
      suggestions: number
    }
  }
  files: SpecFile[]
  duplicateSpecIds: DuplicateSpecId[]
  orphanedSpecIds: OrphanedSpecId[]
  tddQueue: TDDQueueItem[]
  userStoryMetrics: UserStoryMetrics | null
  schemaStructure: SchemaStructureResult | null
}

interface DeepStructureIssue {
  readonly schemaPath: string
  readonly fsPath: string
  readonly propertyName: string
  readonly expectedType: 'file' | 'folder'
  readonly actualType: 'file' | 'folder' | 'missing'
}

export interface NameMirroringIssue {
  readonly schemaPath: string
  readonly fsPath: string
  readonly kind: 'orphan' | 'missing'
  readonly name: string
  readonly detail: string
}

interface USSpecMappingIssue {
  readonly usId: string
  readonly usFilePath: string
  readonly expectedSpecPath: string
  readonly actualSpecPath: string | null
  readonly kind:
    | 'missing-spec-file'
    | 'orphan-spec-file'
    | 'describe-missing-us-id'
    | 'test-missing-spec-id'
    | 'spec-id-not-in-ac'
    | 'ac-spec-id-not-in-file'
    // REPORT-ONLY (a suggestion): an AC row's REGRESSION id that neither a
    // test title nor a regression step title of the story's spec file opens.
    // See `resolvableSpecIds` in `regression-call-sites.ts`.
    | 'ac-regression-id-unresolved'
  readonly detail: string
}

interface USSpecMapping {
  readonly usId: string
  readonly usFilePath: string
  readonly usTitle: string
  readonly expectedSpecPath: string
  readonly specIds: readonly string[]
  /** Subset of `specIds` whose AC row is marked `[ ]` (deferred documentation). */
  readonly deferredSpecIds: readonly string[]
  /** `<PREFIX>-REGRESSION-N` AC rows (see `UserStorySection`). */
  readonly regressionOrdinalIds: readonly string[]
}

interface SchemaStructureResult {
  readonly appSchemaProperties: readonly string[]
  readonly folders: readonly string[]
  readonly simpleFileProperties: readonly string[]
  readonly missingFolders: readonly string[]
  readonly orphanFolders: readonly string[]
  readonly missingIndexFiles: readonly string[]
  readonly deepIssues: readonly DeepStructureIssue[]
  readonly nameMirroringIssues: readonly NameMirroringIssue[]
  readonly discriminatedUnions: readonly DiscriminatedUnionInfo[]
  readonly variantCoverageIssues: readonly VariantCoverageIssue[]
}

interface DuplicateSpecId {
  specId: string
  locations: Array<{
    file: string
    line: number
    testName: string
  }>
}

/**
 * What the git history says of the last thirty days. For the terminal only, never
 * for `SPEC-PROGRESS.md`: see {@link SpecState}.
 */
interface TDDAutomationStats {
  totalFixed: number
  fixedByPipeline: number
  fixedManually: number
  fixedLast24h: number
  fixedLast7d: number
  fixedLast30d: number
  avgFixesPerDay: number
}

interface TDDQueueItem {
  specId: string
  description: string
  file: string
  line: number
  priority: number
}

interface GitHubReference {
  type: 'pr' | 'issue' | 'commit'
  number?: number
  hash?: string
  title: string
  specId: string
  date: string
  url?: string
}

interface ProgressDiscrepancy {
  specId: string
  status: 'missing-in-codebase' | 'still-fixme' | 'fixed-but-not-tracked'
  references: GitHubReference[]
  suggestion: string
}

interface VerificationResult {
  allReferences: GitHubReference[]
  discrepancies: ProgressDiscrepancy[]
  fixedSpecIds: Set<string>
}

interface DomainSummary {
  domain: string
  totalFiles: number
  totalTests: number
  passingTests: number
  fixmeTests: number
  progressPercent: number
  files: SpecFile[]
}

// =============================================================================
// User Story Tracking Types
// =============================================================================

interface AcceptanceCriterion {
  id: string // e.g., "API-AUTH-SIGN-UP-EMAIL-001" (Spec ID, primary identifier)
  criterion: string
  specTestId: string | null // Same as id when present (kept for backward compat)
  schema: string
  status: 'complete' | 'partial' | 'not-started'
}

interface UserStory {
  id: string // e.g., "US-AUTH-METHOD-DEV-001"
  title: string
  story: string
  status: 'complete' | 'partial' | 'not-started'
  acceptanceCriteria: AcceptanceCriterion[]
  filePath: string
  domain: string
  featureArea: string
  role: string
}

interface UserStoryMetrics {
  totalStories: number
  totalCriteria: number
  // Stories NOT linked to any spec IDs
  storiesToSpecify: UserStory[]
  storiesToSpecifyPercent: number
  // Stories linked to spec IDs with .fixme() status
  storiesSpecifiedNotImplemented: UserStory[]
  storiesSpecifiedNotImplementedPercent: number
  // Stories linked to passing spec IDs
  storiesSpecifiedAndImplemented: UserStory[]
  storiesSpecifiedAndImplementedPercent: number
  // All stories organized by domain
  byDomain: Map<string, UserStory[]>
}

interface OrphanedSpecId {
  specId: string
  file: string
  line: number
  testName: string
}

// =============================================================================
// Constants
// =============================================================================

// Spec ID forms: numbered (`<PREFIX>-001`), regression (`<PREFIX>-REGRESSION`),
// or split parallel regression (`<PREFIX>-REGRESSION-1`/`-2`/`-3` — a deliberate
// CI suite-time optimization). The optional `-\d+` ordinal MUST be inside
// the capture group so split-regression siblings keep distinct IDs.
const SPEC_ID_PATTERN = /^([A-Z]+-[A-Z0-9-]+-(?:\d{3}|REGRESSION(?:-\d+)?))/
const GIVEN_PATTERN = /\/\/\s*GIVEN/i
const WHEN_PATTERN = /\/\/\s*(WHEN|GIVEN\/WHEN|WHEN\/THEN)/i
const THEN_PATTERN = /\/\/\s*(THEN|WHEN\/THEN)/i
// Implicit THEN: expect().rejects or expect().resolves patterns (assertion is built into the expect)
const IMPLICIT_THEN_PATTERN = /\.\s*(rejects|resolves)\s*\.\s*(toThrow|toBe|toEqual|toMatch)/
/**
 * Title-capture patterns for `test(...)`, `test.fixme(...)` and
 * `test.describe(...)`.
 *
 * The title must be captured up to its **matching** closing delimiter, so the
 * two other quote characters may appear freely inside it. The earlier form —
 * `['"`]([^'"`]+)['"`]` — stopped at the first inner quote of ANY kind, which
 * silently truncated 275 titles across `specs/` (e.g. `access: 'authenticated'
 * returns 401 …` was captured as `access:`). Truncation is not cosmetic: it
 * hides the status code from `extractHttpStatusCodes`, blinding the
 * `AC_TEST_STATUS_CONFLICT` hard error, and it feeds truncated text to
 * `--sync-criteria-all`, which writes the map back into docs.
 *
 * Group 1 is the opening delimiter (backreferenced to require a matching
 * close); **group 2 is the title**.
 *
 * `\\.` consumes backslash escapes so `'it\'s'` does not terminate early. The
 * escape is kept verbatim in the capture (no unescaping) — harmless here, as
 * every consumer either tokenizes on non-alphanumerics or prefix-matches a
 * spec ID. Deliberately unsupported: titles containing a raw newline (only
 * reachable via a multi-line template literal) and titles built by template
 * interpolation, both absent from `specs/`.
 *
 * Exported for unit testing.
 */
export const TEST_PATTERN = TEST_TITLE_PATTERN
export const TEST_FIXME_PATTERN = TEST_FIXME_TITLE_PATTERN
export const DESCRIBE_PATTERN = /test\.describe\s*\(\s*(['"`])((?:\\.|(?!\1)[^\\\n])*)\1/
const TAG_PATTERN =
  /\{\s*tag:\s*(?:['"`](@spec|@regression)['"`]|\[['"`](@spec|@regression)['"`](?:,\s*['"`]@domain:[^'"`]+['"`])*\])\s*\}/
const DOMAIN_TAG_PATTERN = /@domain:([a-z][-a-z]*)/
const TODO_PATTERN = /\/\/\s*TODO[:\s](.+?)(?:\n|$)/gi

/**
 * True when a spec ID denotes a @regression test, including split parallel
 * regression siblings (`<PREFIX>-REGRESSION-1`/`-2`/`-3`). Use this instead of
 * `id.endsWith('-REGRESSION')`, which silently misses ordinal-suffixed siblings.
 */
function isRegressionSpecId(specId: string): boolean {
  return /-REGRESSION(?:-\d+)?$/.test(specId)
}

export const SPECS_DIR = join(process.cwd(), 'specs')
const OUTPUT_FILE = join(process.cwd(), 'SPEC-PROGRESS.md')
const WARNINGS_FILE = join(process.cwd(), 'SPEC-WARNINGS.md')
const OLD_OUTPUT_FILE = join(process.cwd(), 'SPEC-STATE.md') // For migration
const README_FILE = join(process.cwd(), 'README.md')
export const USER_STORIES_DIR = join(process.cwd(), 'docs/user-stories')
const SCHEMA_MODEL_DIRS = ['src/domain/models/app', 'src/domain/models/api']
const FILE_HEADER_SCHEMA_PATTERN = /^>\s*\*\*Schema\*\*:\s*(.+)/m
const FILE_HEADER_API_ROUTES_PATTERN = /^>\s*\*\*API Routes\*\*:\s*(.+)/m
/**
 * Matches an API route entry inside an `> **API Routes**:` blockquote header.
 *
 * Method token formats supported:
 *   - Single method:   `GET /api/...`
 *   - Pipe alternation: `GET|PUT /api/...`        (= GET and PUT, same path)
 *   - CRUD shorthand:  `CRUD /api/...`            (= GET, POST, PUT, PATCH, DELETE)
 *
 * Only the path is consumed by `extractApiRouteStructure` (method names are
 * not used downstream), so the regex accepts any token of `GET`, `POST`,
 * `PUT`, `PATCH`, `DELETE`, `HEAD`, `OPTIONS`, or `CRUD` optionally followed
 * by additional `|METHOD` alternates.
 */
const API_ROUTE_ENTRY_PATTERN =
  /`(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|CRUD)(?:\|(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS))*\s+\/api\/([^`]+)`/g
const API_ROUTE_ROOT_SPECIAL = new Set(['openapi.json', 'scalar'])
/** Action verbs, transport mechanisms, and non-resource path segments to exclude from sub-resource detection. */
const API_ROUTE_ACTION_SEGMENTS = new Set([
  'batch',
  'upsert',
  'restore',
  'replay',
  'cancel',
  'sse',
  'subscribe',
  'rebuild',
  'send',
  'verify',
  'enable',
  'disable',
  'read',
  'dismiss',
  'test',
  'retry',
  'tools',
  'history',
  'overview',
  'pages',
  'referrers',
  'devices',
  'campaigns',
  'collect',
  'trash',
  'admin',
  'email',
  'openapi',
])
/** Actions only beneath one parent: a webhook's `deliveries` log, not `signatures/deliveries`. */
const API_ROUTE_SCOPED_ACTIONS = new Map([['deliveries', 'webhooks']])
/**
 * Verb roots that, when appearing as the FIRST hyphen-fragment of a route
 * segment, signal that the whole segment is an action endpoint rather than
 * a sub-resource (e.g. `sign-in`, `create-user`, `purge-due`, `set-role`).
 *
 * Hyphenated segments NOT starting with one of these verbs are treated as
 * legitimate multi-word sub-resources (e.g. `user-views`,
 * `user-table-preferences`, `active-scope`, `magic-link`).
 */
const API_ROUTE_ACTION_VERB_PREFIXES = new Set([
  'accept',
  'change',
  'create',
  'delete',
  'get',
  'impersonate',
  'invite',
  'list',
  'purge',
  'request',
  'reset',
  'revoke',
  'set',
  'sign',
  'stop',
  'verify',
])

// User Story parsing patterns
const USER_STORY_STATUS_PATTERN = /\*\*Status\*\*:\s*`\[([x~\s])\]`/
// Match spec test IDs in acceptance criteria tables
// Format: | Spec ID | Criterion | Status |
// Example: | API-AUTH-SIGN-UP-EMAIL-001 | User receives 200 OK... | ✅ |
// Note: The 3rd Status column may contain checkmarks (`✅`) or
// unchecked boxes (`[ ]`). The status column is CAPTURED (group 3) so the
// validator can distinguish "implemented" ACs (which must have a passing spec)
// from "deferred documentation" ACs (`[ ]`, intentionally specless per the
// strict-fixme convention — see specs/account/account-deletion.spec.ts:171 for
// the documented rationale). The negative lookahead `(?!US-)` excludes Coverage
// Summary cross-reference rows (which start with the user-story ID `US-…`) from
// being captured as acceptance criteria. Real spec IDs are `APP-…`, `API-…`,
// `UI-KIT-…`, etc., never `US-…` — so this exclusion is safe and surgical. The
// Criterion (group 2) and Status (group 3) cells use `(?:\\\||[^|])` rather
// than a bare `[^|]` so that a markdown-escaped pipe `\|` inside a cell (the
// standard way to write a literal `|` in a table cell, e.g. a localized page
// title "Changelog \| Sovrium") does not terminate the cell and drop the whole
// AC row from parsing, which would raise a spurious "orphaned spec ID" warning
// for the linked spec. The grammar itself lives in
// `scripts/lib/user-story-criteria.ts`, because `generate-embedded-docs.ts`
// reads the same tables at build time and cannot import THIS file — importing
// it runs the whole progress pipeline and rewrites SPEC-PROGRESS.md as a side
// effect of asking what a table says. The long note above stays here, where its
// reader is.
const ACCEPTANCE_CRITERIA_TABLE_ROW_PATTERN = AC_TABLE_ROW_PATTERN
// Domain/feature/role from file metadata
const FEATURE_AREA_PATTERN = />\s*\*\*Feature Area\*\*:\s*(\S+)/
const ROLE_PATTERN = />\s*\*\*Role\*\*:\s*(.+)/

// =============================================================================
// User Story Validation Types & Patterns (merged from check-user-stories.ts)
// =============================================================================

interface StoryValidationIssue {
  readonly file: string
  /**
   * `error` and `warning` gate `--strict`; `suggestion` is counted and printed
   * but never gates, and is the home for advice a reader may legitimately
   * decline to take. `info` predates that distinction and is neither counted
   * nor printed for story issues — prefer `suggestion` for anything a human
   * should actually see.
   */
  readonly severity: 'error' | 'warning' | 'suggestion' | 'info'
  readonly message: string
  readonly line?: number
  readonly code?: string
}

// Property coverage types for 3-dimensional schema ↔ user story sync validation
type PropertyCoverageLevel = 'full' | 'partial' | 'none'

export interface PropertyCoverageEntry {
  readonly path: string
  readonly topLevelDomain: string
  readonly isLeaf: boolean
  readonly isRecord: boolean
  readonly hasYamlExample: boolean
  readonly hasAcCoverage: boolean
  readonly hasSchemaRef: boolean
  readonly coverageLevel: PropertyCoverageLevel
}

interface UserStorySection {
  readonly id: string
  readonly title: string
  readonly lineNumber: number
  readonly hasAsA: boolean
  readonly hasIWantTo: boolean
  readonly hasSoThat: boolean
  readonly hasAcceptanceCriteria: boolean
  readonly hasImplementationReferences: boolean
  readonly specIds: readonly string[]
  /**
   * Subset of `specIds` whose AC row is marked `[ ]` (deferred documentation
   * per the strict-fixme convention). These IDs are intentionally specless and
   * MUST NOT be required to exist in the corresponding *.spec.ts file by Rule 5.
   */
  readonly deferredSpecIds: readonly string[]
  /**
   * `<PREFIX>-REGRESSION-N` AC rows. `AC_ROW_PATTERN` does not match them.
   * Collected apart, for Rule 5, rather than added to `specIds`, which feeds
   * every AC count and the docs Behaviour block.
   */
  readonly regressionOrdinalIds?: readonly string[]
  readonly schemaRefs: readonly string[]
  readonly specFileRefs: readonly string[]
}

export interface UserStoryFileValidation {
  readonly path: string
  readonly relativePath: string
  readonly hasH1: boolean
  readonly hasFeatureArea: boolean
  readonly stories: readonly UserStorySection[]
  readonly issues: readonly StoryValidationIssue[]
  readonly rawContent: string
}

// Patterns for structural validation
const US_HEADING_PATTERN = /^## (US-[\w-]+):\s*(.+)/
const AC_ROW_PATTERN = /^\|\s*`?([A-Z]+-[A-Z0-9-]+-(?:\d{3}|REGRESSION))`?\s*\|/
const AC_ORDINAL_REGRESSION_ROW_PATTERN = /^\|\s*`?([A-Z]+-[A-Z0-9-]+-REGRESSION-\d+)`?\s*\|/
// Pattern available for future use: /`([\w-]+)`/
const IMPL_SCHEMA_PATTERN = /\*\*(?:API )?Schema\*\*:\s*`([^`]+)`/
const IMPL_SPEC_PATTERN = /\*\*E2E Spec\*\*:\s*`([^`]+)`/
const USER_STORIES_RELATIVE_DIR = 'docs/user-stories'

// US quality enforcement constants
const ALLOWED_SPEC_PREFIXES = [
  'APP-',
  'API-',
  'CLI-',
  'MIGRATION-',
  'ADMIN-',
  'STATIC-',
  'OBS-',
] as const
const AC_HIGH_CAP = 30 // warning: story has too many ACs
const AC_EXTREME_CAP = 50 // warning: strongly suggest splitting
const AC_LOW_FLOOR = 1 // warning: file has only 1 AC total, consider merging
const PATH_ABBREVIATIONS: Record<string, string> = {
  authentication: 'AUTH',
  internationalization: 'I18N',
  'user-management': 'USER-MGMT',
  'activity-monitoring': 'ACTIVITY',
}

// =============================================================================
// User Story Validation Functions (merged from check-user-stories.ts)
// =============================================================================

/**
 * Split a markdown table row into cells on UNescaped pipe (`|`) delimiters.
 *
 * A backslash-escaped pipe (`\|`) inside a cell is literal content (GFM
 * convention) and must NOT create a column boundary. Splitting on a raw `|`
 * miscounts columns when a cell embeds `\|` (e.g. a regex or union type in a
 * criterion description), producing spurious "AC table header has N columns"
 * warnings. We split on `|` that is not preceded by a backslash, then restore
 * each `\|` to a literal `|` within the resulting cells.
 */
export const splitMarkdownTableCells = (line: string): readonly string[] => splitCells(line)

/**
 * Parse a single user story section (between ## US- headings) for structural validation.
 */
function parseStorySection(
  file: string,
  id: string,
  title: string,
  lineNumber: number,
  lines: readonly string[],
  issues: StoryValidationIssue[]
): UserStorySection {
  const content = lines.join('\n')

  // Check US ID format: US-{TAXONOMY} (single-story) or US-{TAXONOMY}-{NNN} (multi-story)
  if (!/^US-[A-Z][A-Z0-9][\w-]*$/.test(id)) {
    issues.push({
      file,
      severity: 'warning',
      message: `US ID "${id}" does not follow US-{TAXONOMY} or US-{TAXONOMY}-{NNN} pattern`,
      line: lineNumber,
    })
  }

  // Check "As a" / "I want to" / "so that"
  const hasAsA = /\*\*As a\*\*/.test(content)
  const hasIWantTo = /\*\*I want to\*\*/.test(content)
  const hasSoThat = /\*\*so that\*\*/.test(content)

  if (!hasAsA)
    issues.push({
      file,
      severity: 'warning',
      message: `${id}: Missing "**As a**" phrase`,
      line: lineNumber,
    })
  if (!hasIWantTo)
    issues.push({
      file,
      severity: 'warning',
      message: `${id}: Missing "**I want to**" phrase`,
      line: lineNumber,
    })
  if (!hasSoThat)
    issues.push({
      file,
      severity: 'warning',
      message: `${id}: Missing "**so that**" phrase`,
      line: lineNumber,
    })

  // Check Acceptance Criteria
  const hasAcceptanceCriteria = /### Acceptance Criteria/.test(content)
  if (!hasAcceptanceCriteria)
    issues.push({
      file,
      severity: 'warning',
      message: `${id}: Missing ### Acceptance Criteria section`,
      line: lineNumber,
    })

  // Parse AC rows (3-column format: | Spec ID | Criterion | Status |).
  // Status column distinguishes implemented (`✅`, `[x]`, `x`) from deferred
  // (`[ ]`, empty, dash) ACs. Deferred IDs are tracked separately so Rule 5
  // can skip the "spec ID must exist in spec file" check for them.
  const specIds: string[] = []
  const deferredSpecIds: string[] = []
  const regressionOrdinalIds: string[] = []
  let inAcTable = false
  let acTableHeaderSeen = false

  for (const line of lines) {
    if (/### Acceptance Criteria/.test(line)) {
      inAcTable = true
      acTableHeaderSeen = false
      continue
    }
    if (inAcTable && /^###?\s/.test(line) && !/### Acceptance Criteria/.test(line)) {
      inAcTable = false
      continue
    }
    if (inAcTable) {
      if (/^\|[\s-|]+\|$/.test(line)) {
        acTableHeaderSeen = true
        continue
      }
      if (!acTableHeaderSeen && /^\|.*Spec.*ID.*\|/.test(line)) {
        const columns = splitMarkdownTableCells(line).filter((c) => c.trim().length > 0)
        if (columns.length !== 3)
          issues.push({
            file,
            severity: 'warning',
            message: `${id}: AC table header has ${columns.length} columns, expected 3`,
          })
        continue
      }
      const acMatch = AC_ROW_PATTERN.exec(line)
      if (acMatch?.[1]) {
        specIds.push(acMatch[1])
        const cells = splitMarkdownTableCells(line)
          .map((c) => c.trim())
          .filter((c) => c.length > 0)
        const statusCell = cells[cells.length - 1] ?? ''
        const isComplete = /✅|^\[x\]$|^x$/i.test(statusCell)
        if (!isComplete) deferredSpecIds.push(acMatch[1])
      }
      const ordinalMatch = AC_ORDINAL_REGRESSION_ROW_PATTERN.exec(line)
      if (ordinalMatch?.[1]) regressionOrdinalIds.push(ordinalMatch[1])
    }
  }

  // Check for empty AC table (info — may reference another file for shared AC)
  if (hasAcceptanceCriteria && specIds.length === 0)
    issues.push({ file, severity: 'info', message: `${id}: Acceptance Criteria table is empty` })

  // Duplicate Spec IDs within a single user story
  const seenSpecIds = new Set<string>()
  for (const specId of specIds) {
    if (seenSpecIds.has(specId))
      issues.push({ file, severity: 'error', message: `${id}: Duplicate Spec ID: ${specId}` })
    seenSpecIds.add(specId)
  }

  // Check Implementation References
  const hasImplementationReferences = /### Implementation References/.test(content)
  if (!hasImplementationReferences)
    issues.push({
      file,
      severity: 'warning',
      message: `${id}: Missing ### Implementation References section`,
      line: lineNumber,
    })

  // Extract schema and spec file references
  const schemaRefs: string[] = []
  const specFileRefs: string[] = []
  let inImplRefs = false
  for (const line of lines) {
    if (/### Implementation References/.test(line)) {
      inImplRefs = true
      continue
    }
    if (inImplRefs && /^###?\s/.test(line)) {
      inImplRefs = false
      continue
    }
    if (inImplRefs) {
      const schemaMatch = IMPL_SCHEMA_PATTERN.exec(line)
      if (schemaMatch?.[1]) schemaRefs.push(schemaMatch[1])
      const specFileMatch = IMPL_SPEC_PATTERN.exec(line)
      if (specFileMatch?.[1]) specFileRefs.push(specFileMatch[1])
    }
  }

  return {
    id,
    title,
    lineNumber,
    hasAsA,
    hasIWantTo,
    hasSoThat,
    hasAcceptanceCriteria,
    hasImplementationReferences,
    specIds,
    deferredSpecIds,
    regressionOrdinalIds,
    schemaRefs,
    specFileRefs,
  }
}

/**
 * Parse a user story markdown file for structural validation.
 */
function parseUserStoryFileForValidation(
  relativePath: string,
  content: string
): UserStoryFileValidation {
  const lines = content.split('\n')
  const issues: StoryValidationIssue[] = []

  const hasH1 = lines.some((line) => /^# .+/.test(line))
  if (!hasH1) issues.push({ file: relativePath, severity: 'warning', message: 'Missing H1 title' })

  const hasFeatureArea = lines.some((line) => />\s*\*\*Feature Area\*\*:/.test(line))
  if (!hasFeatureArea)
    issues.push({
      file: relativePath,
      severity: 'warning',
      message: 'Missing Feature Area metadata',
    })

  const stories: UserStorySection[] = []
  let currentStoryStart = -1
  let currentStoryId = ''
  let currentStoryTitle = ''

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? ''
    const match = US_HEADING_PATTERN.exec(line)
    if (match) {
      if (currentStoryStart >= 0) {
        const storyContent = lines.slice(currentStoryStart, i)
        stories.push(
          parseStorySection(
            relativePath,
            currentStoryId,
            currentStoryTitle,
            currentStoryStart + 1,
            storyContent,
            issues
          )
        )
      }
      currentStoryStart = i
      currentStoryId = match[1] ?? ''
      currentStoryTitle = match[2] ?? ''
    }
  }
  if (currentStoryStart >= 0) {
    stories.push(
      parseStorySection(
        relativePath,
        currentStoryId,
        currentStoryTitle,
        currentStoryStart + 1,
        lines.slice(currentStoryStart),
        issues
      )
    )
  }

  if (stories.length === 0 && !relativePath.endsWith('index.md'))
    issues.push({
      file: relativePath,
      severity: 'warning',
      message: 'No user story sections found',
    })

  // Soft cap: info if file has too many stories (>10 suggests splitting by config concern)
  const STORY_SOFT_CAP = 10
  if (stories.length > STORY_SOFT_CAP)
    issues.push({
      file: relativePath,
      severity: 'info',
      message: `File contains ${stories.length} user stories (soft cap: ${STORY_SOFT_CAP}). Consider splitting by config concern.`,
    })

  // Check duplicate US IDs
  const seenUsIds = new Set<string>()
  for (const s of stories) {
    if (seenUsIds.has(s.id))
      issues.push({
        file: relativePath,
        severity: 'error',
        message: `Duplicate user story ID: ${s.id}`,
      })
    seenUsIds.add(s.id)
  }

  return {
    path: `${USER_STORIES_RELATIVE_DIR}/${relativePath}`,
    relativePath,
    hasH1,
    hasFeatureArea,
    stories,
    issues,
    rawContent: content,
  }
}

/**
 * Check if a path's parent directory exists.
 * Used to distinguish "planned feature area" (parent missing) from "file deleted" (parent exists).
 */
async function parentDirExists(filePath: string): Promise<boolean> {
  try {
    await access(dirname(filePath))
    return true
  } catch {
    return false
  }
}

/**
 * Validate that file references in user stories actually exist on disk.
 * Reports warnings for all missing references — both planned feature areas
 * (parent directory missing) and missing files in existing directories.
 */
async function validateFileReferences(
  files: readonly UserStoryFileValidation[]
): Promise<StoryValidationIssue[]> {
  const issues: StoryValidationIssue[] = []
  for (const file of files) {
    for (const story of file.stories) {
      for (const schemaRef of story.schemaRefs) {
        // Strip optional `#tag` suffix before disk lookup — the tag is a
        // marker for narrowing to a discriminator variant, not part of the
        // path.
        const physicalPath = schemaRef.split('#')[0] ?? schemaRef
        try {
          await access(physicalPath)
        } catch {
          try {
            await access(physicalPath.replace(/\/$/, ''))
          } catch {
            const parentExists = await parentDirExists(physicalPath)
            const suffix = parentExists ? '' : ' (planned feature area)'
            issues.push({
              file: file.relativePath,
              severity: 'warning',
              message: `${story.id}: Schema path does not exist: ${schemaRef}${suffix}`,
            })
          }
        }
      }
      // NOTE: E2E Spec path validation removed — subsumed by US↔Spec Mapping
      // which derives expected spec paths algorithmically from US file paths.
    }
  }
  return issues
}

// Spec-id references are checked by validateUSSpecMapping() Rule 5
// (ac-spec-id-not-in-file), which tells you WHICH file should contain the test.

// =============================================================================
// Schema Coherence Validation (YAML config + JSON API responses)
// =============================================================================

// `generateAppJsonSchema` is the one in
// `src/domain/models/app/app-json-schema.ts` — see the import above.
//
// There is one generator: two copies would drift.

/**
 * Extract fenced YAML code blocks from markdown content.
 * Returns array of { yaml, lineNumber }.
 */
function extractYamlConfigBlocks(content: string): Array<{ yaml: string; lineNumber: number }> {
  const blocks: Array<{ yaml: string; lineNumber: number }> = []
  const lines = content.split('\n')
  let inBlock = false
  let blockLines: string[] = []
  let blockStart = 0

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? ''
    if (!inBlock && line.trim() === '```yaml') {
      inBlock = true
      blockLines = []
      blockStart = i + 2 // 1-indexed, next line
    } else if (inBlock && line.trim() === '```') {
      inBlock = false
      blocks.push({ yaml: blockLines.join('\n'), lineNumber: blockStart })
    } else if (inBlock) {
      blockLines.push(line)
    }
  }

  return blocks
}

/**
 * Recursively extract dot-paths from a plain JS object.
 */
function extractDotPaths(obj: unknown, prefix?: string): string[] {
  if (obj === null || typeof obj !== 'object') return []
  if (Array.isArray(obj)) {
    // Traverse array elements to extract paths from object items
    const pathSet = new Set<string>()
    for (const item of obj) {
      for (const p of extractDotPaths(item, prefix)) {
        pathSet.add(p)
      }
    }
    return [...pathSet]
  }
  const paths: string[] = []
  for (const key of Object.keys(obj as Record<string, unknown>)) {
    const fullPath = prefix ? `${prefix}.${key}` : key
    paths.push(fullPath)
    paths.push(...extractDotPaths((obj as Record<string, unknown>)[key], fullPath))
  }
  return paths
}

/**
 * Find the most similar valid key for "did you mean?" suggestions.
 */
function findSimilarKey(invalidPath: string, validPaths: readonly string[]): string | null {
  const parts = invalidPath.split('.')
  const lastPart = parts[parts.length - 1] ?? ''
  const parentPath = parts.slice(0, -1).join('.')

  // Check sibling keys (same parent)
  const siblings = validPaths.filter((p) => {
    const pParts = p.split('.')
    return pParts.slice(0, -1).join('.') === parentPath
  })

  for (const sibling of siblings) {
    const siblingLast = sibling.split('.').pop() ?? ''
    if (
      (lastPart && siblingLast.toLowerCase().includes(lastPart.toLowerCase())) ||
      (lastPart && lastPart.toLowerCase().includes(siblingLast.toLowerCase()))
    ) {
      return sibling
    }
  }

  return null
}

/**
 * Compute the Levenshtein (edit) distance between two strings.
 * Uses a space-optimized single-row dynamic programming approach.
 */
function levenshteinDistance(a: string, b: string): number {
  if (a.length === 0) return b.length
  if (b.length === 0) return a.length

  // Ensure b is the shorter string for space optimization
  if (a.length < b.length) {
    const tmp = a
    a = b
    b = tmp
  }

  const bLen = b.length
  const row = Array.from({ length: bLen + 1 }, (_, i) => i)

  for (let i = 0; i < a.length; i++) {
    let prev = i + 1
    for (let j = 0; j < bLen; j++) {
      const cost = a[i] === b[j] ? 0 : 1
      const val = Math.min(
        prev + 1, // insert
        (row[j + 1] ?? 0) + 1, // delete
        (row[j] ?? 0) + cost // substitute
      )
      row[j] = prev
      prev = val
    }
    row[bLen] = prev
  }

  return row[bLen] ?? 0
}

// =============================================================================
// Criterion ↔ Test-Title Reconciliation (D1)
// =============================================================================
//
// `updateAcceptanceCriteriaTables` rewrites ONLY the Status column, from
// `passingSpecIds`. It has the Criterion cell parsed in hand and never compares
// it to anything. So a ✅ provably means "a test with this ID passes" and says
// NOTHING about what that test actually tests.
//
// The failure mode this creates is a spec that is green while the criterion it
// sits next to describes different behaviour — a mislabelled guarantee that
// reads as coverage. Measured on the current corpus: ~7,100 AC rows have a
// comparable test, and ~88 of them name an HTTP status code that DISAGREES
// with the status code named in their test's title.
//
// Two signals, deliberately asymmetric in severity:
//
//   HARD ERROR  — both sides name an HTTP status code and the sets are
//                 disjoint. Unambiguous: a status code is not prose. This is
//                 the high-precision filter.
//   SOFT WARN   — token overlap below CRITERION_OVERLAP_WARN_THRESHOLD.
//                 Advisory only: ~900 rows trip it, and `-REGRESSION` rows are
//                 exempt because they legitimately paraphrase (one workflow
//                 test folds in many criteria).

/**
 * HTTP status codes recognised when comparing a criterion to a test title.
 *
 * An explicit allowlist rather than `[1-5]\d{2}`: "200", "400" and "500" are
 * extremely plausible record counts and limits, and a bare-number match would
 * turn "returns 200 records" vs "returns 500 records" into a hard build
 * failure. Combined with QUANTITY_UNIT below, a number only counts as a status
 * code when nothing marks it as a quantity.
 */
const HTTP_STATUS_CODES: ReadonlySet<string> = new Set([
  '200',
  '201',
  '202',
  '204',
  '301',
  '302',
  '303',
  '304',
  '307',
  '308',
  '400',
  '401',
  '402',
  '403',
  '404',
  '405',
  '409',
  '410',
  '413',
  '415',
  '422',
  '423',
  '429',
  '500',
  '501',
  '502',
  '503',
  '504',
])

/** A number followed by one of these is a quantity, not a status code. */
const QUANTITY_UNIT =
  /^\s*(?:-|–|to\b)?\s*(?:records?|rows?|items?|entries|entities|fields?|users?|files?|bytes?|chars?|characters?|ms|milliseconds?|seconds?|minutes?|requests?|calls?|px|k[bB]|m[bB]|g[bB]|results?|pages?|columns?|tables?|specs?|tests?|%)/

/**
 * Extract the HTTP status codes a piece of text asserts.
 *
 * Digits only — named statuses ("Forbidden", "Not Found") are deliberately NOT
 * mapped to codes. Prose uses those words as vocabulary rather than assertion,
 * and mapping them produced measured false positives: a criterion merely
 * *listing* the error enum (`UNAUTHORIZED, FORBIDDEN, NOT_FOUND, ...`) was
 * flagged as asserting 401/403. On a hard-error gate, precision wins.
 *
 * Exported for unit testing.
 */
export function extractHttpStatusCodes(text: string): ReadonlySet<string> {
  const codes = new Set<string>()
  for (const match of text.matchAll(/\b([1-5]\d{2})\b/g)) {
    const code = match[1] as string
    if (!HTTP_STATUS_CODES.has(code)) continue
    if (QUANTITY_UNIT.test(text.slice((match.index ?? 0) + 3))) continue
    codes.add(code)
  }
  return codes
}

/**
 * Strip the `SPEC-ID: ` prefix from a test title, leaving the description.
 * Exported for unit testing.
 */
export function stripSpecIdPrefix(title: string): string {
  return title
    .replace(SPEC_ID_PATTERN, '')
    .replace(/^\s*:\s*/, '')
    .trim()
}

/**
 * Words carrying no discriminating signal when comparing a criterion to a test
 * title — including the GIVEN/WHEN/THEN and "should return" scaffolding that
 * appears in nearly every title.
 */
const CRITERION_STOP_WORDS: ReadonlySet<string> = new Set([
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'from',
  'when',
  'then',
  'given',
  'should',
  'must',
  'will',
  'returns',
  'return',
  'user',
  'not',
  'are',
  'was',
  'its',
  'via',
  'per',
  'has',
  'have',
  'does',
  'each',
  'any',
  'all',
  'but',
])

/**
 * Tokenize for overlap scoring: drop backtick delimiters, punctuation, and stop
 * words.
 *
 * Only the delimiters are stripped — the span CONTENTS are kept. Deleting them
 * (`` /`[^`]*`/g `` → `' '`) made the comparison asymmetric and penalised the
 * house style: acceptance criteria backtick their identifiers as the docs style
 * guide requires, while test titles carry the same identifiers as bare prose.
 * So `` `resource.type` `` contributed 0 tokens on the criterion side against 2
 * on the title side, and following the guide structurally lowered the score.
 */
function criterionTokens(text: string): ReadonlySet<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/`/g, ' ')
      .split(/[^a-z0-9]+/)
      .filter((token) => token.length > 2 && !CRITERION_STOP_WORDS.has(token))
  )
}

/** Overlap threshold below which a criterion/title pair is reported as drifting. */
const CRITERION_OVERLAP_WARN_THRESHOLD = 0.34

/**
 * Fraction of the smaller token set that appears in the larger.
 *
 * Min-normalised rather than Jaccard so a terse test title compared against a
 * long, detailed criterion is not penalised purely for the length difference.
 * Returns 1 (i.e. "no signal, do not report") when either side tokenizes empty.
 *
 * Exported for unit testing.
 */
export function criterionTitleOverlap(criterion: string, title: string): number {
  const a = criterionTokens(criterion)
  const b = criterionTokens(title)
  if (a.size === 0 || b.size === 0) return 1
  let shared = 0
  for (const token of a) if (b.has(token)) shared++
  return shared / Math.min(a.size, b.size)
}

/** An AC row whose criterion disagrees with the title of the test it links to. */
export interface CriterionTitleMismatch {
  readonly file: string
  readonly line: number
  readonly specId: string
  readonly criterion: string
  readonly title: string
  readonly kind: 'status-conflict' | 'low-overlap'
  readonly criterionCodes: readonly string[]
  readonly titleCodes: readonly string[]
  readonly overlap: number
}

/** Line-scoped AC row matcher (non-global; the shared one is `/g` and stateful). */
const AC_ROW_WITH_CRITERION =
  /^\|\s*`?(?!US-)([A-Z]+-[A-Z0-9-]+-(?:\d{3}|REGRESSION))`?\s*\|\s*((?:\\\||[^|])+)\s*\|\s*((?:\\\||[^|])*?)\s*\|$/

/** An acceptance-criteria table row carrying both a spec ID and a criterion cell. */
export interface AcTableRow {
  /** 1-based line number within the user-story file. */
  readonly line: number
  readonly specId: string
  readonly criterion: string
}

/**
 * Extract every acceptance-criteria row that links a spec ID to a criterion.
 *
 * Exported so `scripts/analyze-criterion-drift.ts` classifies drift against the
 * SAME row set this validator reconciles — a second copy of the row regex would
 * silently disagree at the edges (escaped pipes, backticked IDs, `-REGRESSION`
 * suffixes) and misreport the per-file warn ratio.
 */
export function extractAcRows(content: string): readonly AcTableRow[] {
  const rows: AcTableRow[] = []
  const lines = content.split('\n')

  for (let i = 0; i < lines.length; i++) {
    const rowMatch = (lines[i] as string).match(AC_ROW_WITH_CRITERION)
    if (!rowMatch) continue
    rows.push({
      line: i + 1,
      specId: rowMatch[1] as string,
      criterion: (rowMatch[2] ?? '').trim(),
    })
  }

  return rows
}

/**
 * Reconcile every AC row's Criterion cell against the title of the spec test
 * it claims to be satisfied by.
 *
 * Exported for unit testing.
 */
export function findCriterionTitleMismatches(
  relativePath: string,
  content: string,
  specTitles: ReadonlyMap<string, string>
): readonly CriterionTitleMismatch[] {
  const mismatches: CriterionTitleMismatch[] = []

  for (const { line, specId, criterion } of extractAcRows(content)) {
    const rawTitle = specTitles.get(specId)
    // No linked test — a different check owns that; nothing to reconcile here.
    if (!rawTitle) continue

    const title = stripSpecIdPrefix(rawTitle)
    const criterionCodes = extractHttpStatusCodes(criterion)
    const titleCodes = extractHttpStatusCodes(title)
    const overlap = criterionTitleOverlap(criterion, title)

    const bothNameAStatus = criterionCodes.size > 0 && titleCodes.size > 0
    const disjoint = ![...criterionCodes].some((code) => titleCodes.has(code))

    if (bothNameAStatus && disjoint) {
      mismatches.push({
        file: relativePath,
        line,
        specId,
        criterion,
        title,
        kind: 'status-conflict',
        criterionCodes: [...criterionCodes],
        titleCodes: [...titleCodes],
        overlap,
      })
      continue
    }

    // `-REGRESSION` rows fold several criteria into one workflow test, so a
    // paraphrased criterion is correct by design — exempt from the soft signal.
    if (overlap < CRITERION_OVERLAP_WARN_THRESHOLD && !specId.endsWith('-REGRESSION')) {
      mismatches.push({
        file: relativePath,
        line,
        specId,
        criterion,
        title,
        kind: 'low-overlap',
        criterionCodes: [...criterionCodes],
        titleCodes: [...titleCodes],
        overlap,
      })
    }
  }

  return mismatches
}

/**
 * Turn criterion/title mismatches into pipeline issues.
 *
 * `status-conflict` → error (fails the run). `low-overlap` → warning only;
 * roughly 900 rows trip it today, so promoting it would block every run and
 * teach everyone to pass `--no-error`.
 */
function validateCriterionTitleSync(
  files: readonly UserStoryFileValidation[],
  specTitles: ReadonlyMap<string, string>
): StoryValidationIssue[] {
  const issues: StoryValidationIssue[] = []

  for (const file of files) {
    for (const m of findCriterionTitleMismatches(file.relativePath, file.rawContent, specTitles)) {
      if (m.kind === 'status-conflict') {
        issues.push({
          file: file.relativePath,
          severity: 'error',
          line: m.line,
          code: 'AC_TEST_STATUS_CONFLICT',
          message:
            `${m.specId}: criterion asserts HTTP ${m.criterionCodes.join('/')} but its test asserts ` +
            `${m.titleCodes.join('/')}\n` +
            `      criterion: ${m.criterion}\n` +
            `      test:      ${m.title}`,
        })
      } else {
        issues.push({
          file: file.relativePath,
          severity: 'warning',
          line: m.line,
          code: 'AC_TEST_LOW_OVERLAP',
          message:
            `${m.specId}: criterion shares little wording with its test title ` +
            `(overlap ${m.overlap.toFixed(2)})\n` +
            `      criterion: ${m.criterion}\n` +
            `      test:      ${m.title}`,
        })
      }
    }
  }

  return issues
}

/**
 * Recursively collect all property names from a JSON Schema tree.
 * Walks into $defs, anyOf/oneOf, items, and nested properties.
 */
export function extractAllSchemaPropertyNames(schema: Record<string, unknown>): Set<string> {
  const names = new Set<string>()

  function walk(node: unknown): void {
    if (node === null || typeof node !== 'object' || Array.isArray(node)) return
    const obj = node as Record<string, unknown>

    // Collect property names at this level
    const props = obj['properties'] as Record<string, unknown> | undefined
    if (props) {
      for (const key of Object.keys(props)) {
        names.add(key)
        walk(props[key])
      }
    }

    // Walk $defs
    const defs = obj['$defs'] as Record<string, unknown> | undefined
    if (defs) {
      for (const def of Object.values(defs)) {
        walk(def)
      }
    }

    // Walk anyOf / oneOf branches
    for (const keyword of ['anyOf', 'oneOf'] as const) {
      const branches = obj[keyword] as unknown[] | undefined
      if (branches) {
        for (const branch of branches) {
          walk(branch)
        }
      }
    }

    // Walk items (array element schemas)
    if (obj['items']) {
      walk(obj['items'])
    }

    // Walk additionalProperties if it's a schema object
    if (obj['additionalProperties'] && typeof obj['additionalProperties'] === 'object') {
      walk(obj['additionalProperties'])
    }
  }

  walk(schema)
  return names
}

/**
 * Recursively extract the object keys of a parsed YAML value that are
 * CHECKABLE against schema property names, including keys inside arrays
 * (unlike extractDotPaths which skips arrays).
 *
 * Keys nested under an OPEN RECORD are free-form DATA, not schema properties,
 * so they are deliberately excluded. An open record is a schema node that
 * accepts arbitrary sub-keys — `Schema.Record(...)` (patternProperties /
 * object additionalProperties with no named properties) or `Schema.Unknown`.
 * Its sub-keys are legitimately absent from the AppSchema property vocabulary,
 * so comparing them against it produces guaranteed false positives:
 *
 * - `theme.colors.border`  — a canonical colour ROLE key (DESIGN_COLOR_VARS
 *   maps it to `--border`), one edit from the schema property `order`
 * - `pages.meta.schema.@type` — JSON-LD, one edit from `type`
 * - `automations.actions.props.headers.Accept` — an HTTP header, one edit
 *   from `accept`
 * - `pages.scripts.config.apiUrl` — author-defined script config, one edit
 *   from `appUrl`
 *
 * `recordPaths` comes from `extractValidPaths()`, i.e. it is DERIVED from the
 * generated JSON Schema rather than hardcoded — a record added, removed, or
 * renamed in `src/domain/models/app/` updates this exclusion automatically.
 *
 * Paths use the same flattened dot notation as `extractDotPaths()` (array
 * indices are transparent), which is the notation `recordPaths` is keyed by.
 * The record NODE's own key stays checkable; only its subtree is skipped.
 */
export function extractCheckableYamlKeys(
  obj: unknown,
  recordPaths: ReadonlySet<string>
): Set<string> {
  const keys = new Set<string>()

  function walk(node: unknown, path: string): void {
    if (node === null || typeof node !== 'object') return
    if (Array.isArray(node)) {
      for (const item of node) {
        walk(item, path)
      }
      return
    }
    for (const key of Object.keys(node as Record<string, unknown>)) {
      keys.add(key)
      const childPath = path ? `${path}.${key}` : key
      // Stop at an open record: everything below it is free-form data.
      if (recordPaths.has(childPath)) continue
      walk((node as Record<string, unknown>)[key], childPath)
    }
  }

  walk(obj, '')
  return keys
}

/**
 * Check if two strings are plural/singular variants of each other.
 * E.g., "filter"/"filters", "role"/"roles", "table"/"tables".
 */
function isPluralVariant(a: string, b: string): boolean {
  const lower_a = a.toLowerCase()
  const lower_b = b.toLowerCase()
  return lower_a + 's' === lower_b || lower_b + 's' === lower_a
}

/**
 * Detect likely typos in YAML keys by comparing against known schema property names.
 * Uses Levenshtein distance == 1 with min key length 4 and plural exclusion.
 */
export function validateYamlKeyTypos(
  files: readonly UserStoryFileValidation[],
  schemaPropertyNames: ReadonlySet<string>,
  topLevelKeys: ReadonlySet<string>,
  recordPaths: ReadonlySet<string>
): StoryValidationIssue[] {
  const issues: StoryValidationIssue[] = []
  const schemaNames = [...schemaPropertyNames]

  for (const file of files) {
    const content = file.rawContent
    if (!content) continue

    const yamlBlocks = extractYamlConfigBlocks(content)

    for (const block of yamlBlocks) {
      let parsed: unknown
      try {
        parsed = Bun.YAML.parse(block.yaml)
      } catch {
        continue
      }

      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) continue

      const rootKeys = Object.keys(parsed as Record<string, unknown>)
      const isAppConfig = rootKeys.some((k) => topLevelKeys.has(k))
      if (!isAppConfig) continue

      const yamlKeys = extractCheckableYamlKeys(parsed, recordPaths)

      for (const key of yamlKeys) {
        // Skip keys already in schema, short keys, or known schema keys
        if (schemaPropertyNames.has(key) || key.length < 5) continue

        // Find closest schema property by Levenshtein distance
        let bestDistance = Infinity
        let bestMatch = ''
        for (const schemaName of schemaNames) {
          // Only compare keys of similar length (optimization)
          if (Math.abs(key.length - schemaName.length) > 1) continue
          const dist = levenshteinDistance(key, schemaName)
          if (dist < bestDistance) {
            bestDistance = dist
            bestMatch = schemaName
          }
        }

        if (bestDistance === 1 && !isPluralVariant(key, bestMatch)) {
          issues.push({
            file: file.relativePath,
            severity: 'error',
            message: `YAML key "${key}" looks like a typo for "${bestMatch}" (edit distance: 1)`,
            line: block.lineNumber,
          })
        }
      }
    }
  }

  return issues
}

/**
 * Validate YAML config blocks in user story files against the AppSchema.
 */
export function validateYamlConfigCoherence(
  files: readonly UserStoryFileValidation[],
  validPaths: Set<string>,
  recordPaths: Set<string>,
  topLevelKeys: Set<string>,
  truncatedPaths: ReadonlyMap<string, string> = new Map()
): StoryValidationIssue[] {
  const issues: StoryValidationIssue[] = []
  const validPathsArray = [...validPaths]

  // Check if a path falls under a Record-typed ancestor (any sub-key is valid)
  const isUnderRecordPath = (docPath: string): boolean => {
    for (const rp of recordPaths) {
      if (docPath.startsWith(rp + '.')) return true
    }
    return false
  }

  // "Absent from `validPaths`" means INVALID only for a branch the walk actually
  // visited. Under a legal recursion the walk stopped early, so fold the path
  // back onto the anchor that expands the same `$def` and judge it there. The
  // fold is the identity for every path outside a truncated branch.
  const isValidPath = (docPath: string): boolean => {
    if (validPaths.has(docPath) || isUnderRecordPath(docPath)) return true
    const folded = foldRecursivePath(docPath, truncatedPaths)
    if (folded === docPath) return false
    return validPaths.has(folded) || isUnderRecordPath(folded)
  }

  for (const file of files) {
    const content = file.rawContent
    if (!content) continue

    const yamlBlocks = extractYamlConfigBlocks(content)

    for (const block of yamlBlocks) {
      let parsed: unknown
      try {
        parsed = Bun.YAML.parse(block.yaml)
      } catch {
        // Unparseable YAML — skip silently (could be pseudo-code)
        continue
      }

      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) continue

      // Abstain on a `$ref`-bearing block. `$ref` is a real authoring feature
      // that `src/infrastructure/schema/ref-resolver.ts` resolves BEFORE the
      // decode, so it is legitimately absent from AppSchema and reporting it is
      // a confident accusation against a documented feature.
      if (containsRef(parsed)) continue

      const rootKeys = Object.keys(parsed as Record<string, unknown>)
      // Judge a block at the app root only when EVERY root key is an AppSchema
      // top-level key. With `some`, a fragment sharing a single name with
      // a top-level key — a standalone entity file `{name, fields}`, a snippet
      // parsing as `{systemSources, dataSource}` — would be promoted to an app config,
      // and its OTHER keys judged at a position their author never
      // wrote. `fields` is real at `tables[].fields`; `dataSource` is real at
      // `pages.components[].dataSource`. Reporting them as nonexistent is an
      // invented finding, which is worse than a missed one.
      //
      // Both predicates mirror `classifyFence` in `scripts/drift/check-docs-config-fences.ts`
      // — the source of truth for fence classification, from which `containsRef`
      // is imported directly. Keep the two in agreement.
      const isAppConfig = rootKeys.length > 0 && rootKeys.every((k) => topLevelKeys.has(k))
      if (!isAppConfig) continue

      const docPaths = extractDotPaths(parsed)
      for (const docPath of docPaths) {
        if (!isValidPath(docPath)) {
          const hint = findSimilarKey(foldRecursivePath(docPath, truncatedPaths), validPathsArray)
          const hintText = hint ? ` (did you mean "${hint}"?)` : ''
          issues.push({
            file: file.relativePath,
            severity: 'warning',
            message: `YAML config path "${docPath}" does not exist in AppSchema${hintText}`,
            line: block.lineNumber,
          })
        }
      }
    }
  }

  return issues
}

/**
 * Extract fenced JSON code blocks from markdown content.
 * Skips blocks that look like HTTP requests.
 */
function extractJsonResponseBlocks(content: string): Array<{ json: string; lineNumber: number }> {
  const blocks: Array<{ json: string; lineNumber: number }> = []
  const lines = content.split('\n')
  let inBlock = false
  let blockLines: string[] = []
  let blockStart = 0

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? ''
    if (!inBlock && line.trim() === '```json') {
      inBlock = true
      blockLines = []
      blockStart = i + 2
    } else if (inBlock && line.trim() === '```') {
      inBlock = false
      const text = blockLines.join('\n').trim()
      // Skip HTTP request blocks
      if (!/^(POST|GET|PUT|PATCH|DELETE|HEAD|OPTIONS)\s/i.test(text)) {
        blocks.push({ json: text, lineNumber: blockStart })
      }
    } else if (inBlock) {
      blockLines.push(line)
    }
  }

  return blocks
}

/**
 * Build a registry of Zod response schemas from the API schemas barrel export.
 * Only includes exports that look like Zod schema objects (have .safeParse method).
 */
function buildApiSchemaRegistry(): Map<string, { schema: unknown; keys: Set<string> }> {
  const registry = new Map<string, { schema: unknown; keys: Set<string> }>()

  for (const [name, value] of Object.entries(apiSchemas)) {
    // Only include exports that look like Zod schemas
    const v = value as unknown as Record<string, unknown>
    if (
      v &&
      typeof v === 'object' &&
      'safeParse' in v &&
      typeof v.safeParse === 'function' &&
      name.endsWith('Schema')
    ) {
      // Extract top-level keys from Zod schema shape
      const shape = v.shape as Record<string, unknown> | undefined
      if (shape) {
        registry.set(name, {
          schema: v,
          keys: new Set(Object.keys(shape)),
        })
      }
    }
  }

  return registry
}

/**
 * Inspect a Zod schema's `code` field and return the set of literal string values
 * it accepts (single literal → 1-element set; enum → N-element set; anything else → null).
 *
 * Used as a discriminant pre-check in {@link findMatchingApiSchema} so that
 * envelopes sharing key-shape (e.g. `errorResponseSchema` vs
 * `validationErrorResponseSchema`) can be disambiguated by their `code` value
 * before falling through to Jaccard scoring.
 *
 * Zod 4 internal layout (current installed version):
 *   - Literal:  { _def: { type: 'literal', values: ['VALIDATION_ERROR'] } }
 *   - Enum:     { _def: { type: 'enum', entries: { UNAUTHORIZED: 'UNAUTHORIZED', ... } } }
 *   - Optional: { _def: { type: 'optional', ... } }
 */
function getSchemaCodeLiterals(schema: unknown): Set<string> | null {
  const s = schema as { shape?: Record<string, unknown> } | undefined
  const codeField = s?.shape?.['code'] as
    { _def?: { type?: string; values?: unknown; entries?: unknown } } | undefined
  if (!codeField || !codeField._def) return null

  const def = codeField._def
  if (def.type === 'literal' && Array.isArray(def.values)) {
    const literals = (def.values as unknown[]).filter((v): v is string => typeof v === 'string')
    return literals.length > 0 ? new Set(literals) : null
  }
  if (def.type === 'enum' && def.entries && typeof def.entries === 'object') {
    const literals = Object.values(def.entries as Record<string, unknown>).filter(
      (v): v is string => typeof v === 'string'
    )
    return literals.length > 0 ? new Set(literals) : null
  }
  return null
}

/**
 * Find the best matching API schema for a JSON object.
 *
 * Strategy:
 *   1. Discriminant pre-check on `code` literal: if the input has a string `code`,
 *      collect every schema whose `code` field accepts that literal (via z.literal
 *      or z.enum). If exactly one schema matches AND the input satisfies its
 *      *required* keys (e.g. `validationErrorResponseSchema.errors`), return it.
 *      If multiple schemas accept the literal, prefer the one whose required keys
 *      are all present in the input — this makes `errors`-bearing inputs match
 *      `validationErrorResponseSchema`, while bare `{success, message, code}`
 *      inputs match `errorResponseSchema`.
 *   2. Fall through to Jaccard similarity on key sets when no `code`-based
 *      discrimination is possible (no `code` field, no schemas registered with
 *      `code` literals, etc.).
 */
function findMatchingApiSchema(
  jsonObj: Record<string, unknown>,
  registry: Map<string, { schema: unknown; keys: Set<string> }>
): { name: string; schema: unknown } | null {
  const objKeys = new Set(Object.keys(jsonObj))
  if (objKeys.size === 0) return null

  // ── Discriminant pre-check on `code` ─────────────────────────────────────
  const codeValue = jsonObj['code']
  if (typeof codeValue === 'string') {
    // Find all schemas whose `code` literals/enum accept this value.
    const candidates: Array<{ name: string; schema: unknown; keys: Set<string> }> = []
    for (const [name, entry] of registry) {
      const literals = getSchemaCodeLiterals(entry.schema)
      if (literals && literals.has(codeValue)) {
        candidates.push({ name, ...entry })
      }
    }
    if (candidates.length === 1) {
      const only = candidates[0]
      if (only) return { name: only.name, schema: only.schema }
    }
    if (candidates.length > 1) {
      // Prefer the candidate whose *required* keys are all present in the input.
      // This routes `{success, message, code: 'VALIDATION_ERROR', errors: [...]}`
      // → `validationErrorResponseSchema`, and bare `{success, message, code: 'VALIDATION_ERROR'}`
      // → `errorResponseSchema` (which omits the `errors` field).
      // Compute, per candidate, the set of *required* keys (non-optional shape entries).
      const candidatesWithRequired = candidates.map((c) => {
        const shape = (c.schema as { shape?: Record<string, unknown> }).shape ?? {}
        const requiredKeys: string[] = []
        for (const [k, v] of Object.entries(shape)) {
          const fieldDef = (v as { _def?: { type?: string } } | undefined)?._def
          // Zod 4: optional fields carry _def.type === 'optional'.
          if (fieldDef?.type !== 'optional') requiredKeys.push(k)
        }
        return { ...c, requiredKeys }
      })
      // Keep candidates whose required keys are ALL present in the input.
      const fitsRequired = candidatesWithRequired.filter((c) =>
        c.requiredKeys.every((k) => objKeys.has(k))
      )
      // Prefer the most-specific (largest required-key set) match.
      // Example: input `{success, message, code: 'VALIDATION_ERROR', errors: [...]}`
      //   - ERS required: {success, message, code} → 3 → fits
      //   - VES required: {success, message, code, errors} → 4 → fits
      //   Pick VES (4 > 3) — the schema that uses every input field as required.
      // Example: input `{success, message, code: 'VALIDATION_ERROR'}`  (no `errors`)
      //   - ERS required: {success, message, code} → 3 → fits
      //   - VES required: {success, message, code, errors} → 4 → does NOT fit
      //   Pick ERS — VES is filtered out for missing a required key.
      if (fitsRequired.length > 0) {
        const winner = fitsRequired.reduce((best, c) =>
          c.requiredKeys.length > best.requiredKeys.length ? c : best
        )
        return { name: winner.name, schema: winner.schema }
      }
    }
    // If we got here, either no schema accepts this `code` literal, or one accepted it
    // but its required keys did not fit. Fall through to Jaccard so behavior matches
    // the pre-discriminant baseline for unrelated payloads.
  }

  // ── Jaccard fallback (original behavior) ─────────────────────────────────
  let bestMatch: { name: string; schema: unknown } | null = null
  let bestScore = 0

  for (const [name, { schema, keys }] of registry) {
    if (keys.size === 0) continue
    // Jaccard similarity = intersection / union
    const intersection = [...objKeys].filter((k) => keys.has(k)).length
    const union = new Set([...objKeys, ...keys]).size
    const score = intersection / union

    if (score > bestScore && score >= 0.5) {
      bestScore = score
      bestMatch = { name, schema }
    }
  }

  return bestMatch
}

/**
 * Validate JSON response blocks in user story files against Zod API schemas.
 */
function validateJsonResponseCoherence(
  files: readonly UserStoryFileValidation[],
  registry: Map<string, { schema: unknown; keys: Set<string> }>
): StoryValidationIssue[] {
  const issues: StoryValidationIssue[] = []

  for (const file of files) {
    const content = file.rawContent
    if (!content) continue

    const jsonBlocks = extractJsonResponseBlocks(content)

    for (const block of jsonBlocks) {
      let parsed: unknown
      try {
        parsed = JSON.parse(block.json)
      } catch {
        // Unparseable JSON — skip silently (could be pseudo-code or partial)
        continue
      }

      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) continue

      const match = findMatchingApiSchema(parsed as Record<string, unknown>, registry)
      if (!match) continue // No matching schema found — skip silently

      // Run safeParse for full validation
      const zodSchema = match.schema as {
        safeParse: (data: unknown) => {
          success: boolean
          error?: { issues: Array<{ path: Array<string | number>; message: string }> }
        }
      }
      const result = zodSchema.safeParse(parsed)
      if (!result.success && result.error) {
        const errorSummary = result.error.issues
          .slice(0, 3)
          .map((iss) => `${iss.path.join('.')}: ${iss.message}`)
          .join('; ')
        issues.push({
          file: file.relativePath,
          severity: 'error',
          message: `JSON block does not match ${match.name}: ${errorSummary}`,
          line: block.lineNumber,
        })
      }

      // Detect extra keys not in the matched schema (Zod strips them silently)
      if (result.success) {
        const matchEntry = registry.get(match.name)
        if (matchEntry) {
          const extraKeys = Object.keys(parsed as Record<string, unknown>).filter(
            (k) => !matchEntry.keys.has(k)
          )
          if (extraKeys.length > 0) {
            issues.push({
              file: file.relativePath,
              severity: 'warning',
              message: `JSON block has keys not in matched schema ${match.name}: ${extraKeys.join(', ')}`,
              line: block.lineNumber,
            })
          }
        }
      }
    }
  }

  return issues
}

/**
 * Run schema coherence validation: YAML app config + JSON API responses.
 * Returns StoryValidationIssue[] with severity 'warning'.
 */
function validateSchemaCoherence(
  files: readonly UserStoryFileValidation[]
): StoryValidationIssue[] {
  // Part 1: YAML config validation against AppSchema
  const { jsonSchema, paths: validPaths, recordPaths, truncatedPaths } = appSchemaPaths()
  const topLevelKeys = new Set<string>()
  const props = jsonSchema['properties'] as Record<string, unknown> | undefined
  if (props) {
    for (const key of Object.keys(props)) {
      topLevelKeys.add(key)
    }
  }

  const yamlIssues = validateYamlConfigCoherence(
    files,
    validPaths,
    recordPaths,
    topLevelKeys,
    truncatedPaths
  )

  // Part 1b: YAML key typo detection (Levenshtein-based)
  const schemaPropertyNames = extractAllSchemaPropertyNames(jsonSchema)
  const typoIssues = validateYamlKeyTypos(files, schemaPropertyNames, topLevelKeys, recordPaths)

  // Part 2: JSON API response validation against Zod schemas
  const apiRegistry = buildApiSchemaRegistry()
  const jsonIssues = validateJsonResponseCoherence(files, apiRegistry)

  return [...yamlIssues, ...typoIssues, ...jsonIssues]
}

// =============================================================================
// Schema-to-User-Story Linking Validation
// =============================================================================

/**
 * Recursively discover all schema .ts files in SCHEMA_MODEL_DIRS,
 * excluding test files and barrel exports (index.ts).
 */
async function discoverSchemaFiles(): Promise<readonly string[]> {
  const cwd = process.cwd()
  const files: string[] = []

  async function walk(dir: string) {
    try {
      const entries = await readdir(join(cwd, dir), { withFileTypes: true })
      for (const entry of entries) {
        const relPath = join(dir, entry.name)
        if (entry.isDirectory()) {
          await walk(relPath)
        } else if (
          entry.name.endsWith('.ts') &&
          !entry.name.endsWith('.test.ts') &&
          entry.name !== 'index.ts'
        ) {
          files.push(relPath)
        }
      }
    } catch {
      // Directory doesn't exist or can't be read
    }
  }

  for (const dir of SCHEMA_MODEL_DIRS) {
    await walk(dir)
  }
  return files.sort()
}

/**
 * Collect ALL schema references from both file-level headers and per-story
 * Implementation References sections across all user story files.
 */
function collectAllSchemaRefs(files: readonly UserStoryFileValidation[]): Set<string> {
  const refs = new Set<string>()

  for (const file of files) {
    // Extract header-level refs: > **Schema**: `path1`, `path2`
    const headerMatch = FILE_HEADER_SCHEMA_PATTERN.exec(file.rawContent)
    if (headerMatch?.[1]) {
      const backtickRefs = headerMatch[1].matchAll(/`([^`]+)`/g)
      for (const m of backtickRefs) {
        if (m[1]) refs.add(m[1])
      }
    }

    // Collect per-story Implementation References schema refs
    for (const story of file.stories) {
      for (const ref of story.schemaRefs) {
        refs.add(ref)
      }
    }
  }

  return refs
}

/**
 * Determine if a route path segment is an action endpoint (vs. a sub-resource).
 *
 * Exclusion criteria:
 *   1. Empty / param segments (`:id`).
 *   2. Segment is in `API_ROUTE_ACTION_SEGMENTS`, or in `API_ROUTE_SCOPED_ACTIONS` under its parent.
 *   3. Hyphenated segment whose FIRST fragment is a known action verb root
 *      (e.g. `sign-in`, `create-user`, `purge-due`, `set-role`).
 *
 * Hyphenated segments NOT starting with an action verb are treated as
 * legitimate multi-word sub-resources (e.g. `user-views`,
 * `user-table-preferences`, `active-scope`, `magic-link`).
 */
export const isApiRouteActionSegment = (seg: string, parent?: string): boolean => {
  if (!seg || seg.startsWith(':')) return true
  if (API_ROUTE_ACTION_SEGMENTS.has(seg)) return true
  if (API_ROUTE_SCOPED_ACTIONS.has(seg)) return API_ROUTE_SCOPED_ACTIONS.get(seg) === parent
  if (seg.includes('-')) {
    const firstFragment = seg.split('-')[0]
    if (firstFragment && API_ROUTE_ACTION_VERB_PREFIXES.has(firstFragment)) return true
  }
  return false
}

/**
 * Extract API route structure from all user story files.
 * Parses `> **API Routes**: ...` headers and extracts:
 *   - domain: first path segment after /api/ (e.g., "tables", "auth")
 *   - subResources: non-param segments after the domain (e.g., "records", "chat")
 *
 * Returns a Map<domain, Set<subResource>>.
 * Skips unparseable values (wildcards, descriptions, special root paths).
 */
export function extractApiRouteStructure(
  files: readonly UserStoryFileValidation[]
): Map<string, Set<string>> {
  const structure = new Map<string, Set<string>>()

  for (const file of files) {
    const headerMatch = FILE_HEADER_API_ROUTES_PATTERN.exec(file.rawContent)
    if (!headerMatch?.[1]) continue

    const line = headerMatch[1]
    API_ROUTE_ENTRY_PATTERN.lastIndex = 0
    let match: RegExpExecArray | null
    while ((match = API_ROUTE_ENTRY_PATTERN.exec(line)) !== null) {
      const pathAfterApi = match[1]?.split('?')[0] // e.g., "tables/:tableId/records" (strip query params)
      if (!pathAfterApi) continue
      const segments = pathAfterApi.split('/')
      const domain = segments[0]
      if (!domain || API_ROUTE_ROOT_SPECIAL.has(domain) || domain.startsWith(':')) continue

      if (!structure.has(domain)) structure.set(domain, new Set())
      const subs = structure.get(domain)!

      // Every non-param, non-action segment after the domain is a sub-resource;
      // `parent` is the nearest named segment before it (see `isApiRouteActionSegment`).
      for (let i = 1; i < segments.length; i++) {
        const seg = segments[i]
        const parent = segments.slice(0, i).findLast((s) => !s.startsWith(':'))
        if (seg && !isApiRouteActionSegment(seg, parent)) subs.add(seg)
      }
    }
  }

  return structure
}

/**
 * Check if a schema file is covered by any ref (exact match or directory prefix).
 * Refs ending in .ts are matched exactly; all others are treated as directory
 * prefixes (with or without trailing slash).
 */
function isSchemaFileCovered(schemaFile: string, refs: Set<string>): boolean {
  for (const ref of refs) {
    // Strip optional `#tag` suffix — the tag narrows to a discriminator
    // variant within the file but does not change file-level coverage.
    const physical = ref.split('#')[0] ?? ref
    if (physical.endsWith('.ts')) {
      if (schemaFile === physical) return true
    } else {
      const dirPrefix = physical.endsWith('/') ? physical : `${physical}/`
      if (schemaFile.startsWith(dirPrefix)) return true
    }
  }
  return false
}

/**
 * The `models/api/` checks, one law with `Layout Drift`'s `unknown-api-slug`:
 * both read `API_ROUTE_FOLDS` (`eslint/layout.ts`). The logic and its contract
 * live in `./api-schema-structure`.
 */
async function validateApiSchemaStructure(
  files: readonly UserStoryFileValidation[]
): Promise<readonly StoryValidationIssue[]> {
  const routeStructure = extractApiRouteStructure(files)
  const tree = await readApiSchemaTree(process.cwd(), getIndexReexportedBaseNames)
  return [
    ...validateApiSchemaRootFiles(tree.get('')?.files ?? [], new Set(routeStructure.keys())),
    ...validateApiSchemaTree(routeStructure, tree),
  ]
}

/**
 * Validate that every schema file in SCHEMA_MODEL_DIRS is referenced
 * by at least one user story (either in header or Implementation References).
 * Groups orphaned files by parent directory when 3+ are unlinked.
 */
async function validateSchemaLinking(
  files: readonly UserStoryFileValidation[]
): Promise<readonly StoryValidationIssue[]> {
  const schemaFiles = await discoverSchemaFiles()
  const refs = collectAllSchemaRefs(files)
  const issues: StoryValidationIssue[] = []

  // Find unlinked files
  const unlinked = schemaFiles.filter((f) => !isSchemaFileCovered(f, refs))

  // Group by parent directory for concise reporting
  const byDir = new Map<string, string[]>()
  for (const f of unlinked) {
    const dir = f.substring(0, f.lastIndexOf('/') + 1)
    const existing = byDir.get(dir) ?? []
    existing.push(f)
    byDir.set(dir, existing)
  }

  for (const [dir, dirFiles] of byDir) {
    if (dirFiles.length >= 3) {
      issues.push({
        file: 'schema-linking',
        severity: 'warning',
        message: `${dirFiles.length} schema files under ${dir} not linked to any user story`,
      })
    } else {
      for (const f of dirFiles) {
        issues.push({
          file: 'schema-linking',
          severity: 'warning',
          message: `Schema file not linked to any user story: ${f}`,
        })
      }
    }
  }

  return issues
}

// =============================================================================
// Schema Structure Validation (folder mirroring + property coverage)
// =============================================================================

const APP_SCHEMA_DIR = join(process.cwd(), 'src/domain/models/app')
const SPEC_APP_DIR = join(process.cwd(), 'specs/app')

// ─── Template apps: one story file per template ──────────────────────────
//
// `docs/user-stories/template-apps/<slug>/` holds a template's DESIGN TARGET (its
// README, `design/`, `research/`, `reviews/`, `parity/`) and exactly one user-story
// file, `stories.md`. That file is the only thing under the tree validated as
// stories — the rest carries no `## US-` sections and no Feature Area line. Its
// stories are `US-TEMPLATE-<SLUG>-NNN` and its tests `APP-TEMPLATE-<SLUG>-NNN`. One
// story → `specs/templates/<slug>/<slug>.spec.ts`, one spec per template. Two or
// more → one `specs/templates/<slug>/<title-slug>.spec.ts` each, because the
// describe-label rule and both AC↔spec-ID rules read ONE story per spec file: two
// stories sharing a file would each flag the other's ids.

const TEMPLATE_STORY_FILE = /^template-apps\/([a-z0-9][a-z0-9-]*)\/stories\.md$/

/**
 * The template slug a user-story path belongs to, or undefined when the path
 * is not a template's `stories.md`. Takes the path RELATIVE to
 * `docs/user-stories/`.
 */
export const templateStorySlug = (usRelativePath: string): string | undefined =>
  TEMPLATE_STORY_FILE.exec(usRelativePath)?.[1]

/**
 * Whether a markdown file under `docs/user-stories/` is template-apps design
 * material rather than a story file: anything under `template-apps/` that is not
 * `<slug>/stories.md`.
 */
export const isTemplateAppsNonStoryFile = (usRelativePath: string): boolean =>
  usRelativePath.startsWith('template-apps/') && templateStorySlug(usRelativePath) === undefined

// ─── US↔Spec Path Mapping and Validation ─────────────────────────────────

/** Directories to exclude from orphan spec detection */
const SPEC_EXEMPT_DIRS = new Set(['__snapshots__', 'fixtures', 'containers', 'json-schema'])

/**
 * Convert a title like "User Registration" to a kebab slug like "user-registration".
 * Keeps max 6 words to balance readability and file name length.
 */
function titleToSlug(title: string): string {
  return title
    .replace(/[^a-zA-Z0-9\s-]/g, '')
    .trim()
    .split(/\s+/)
    .slice(0, 6)
    .join('-')
    .toLowerCase()
}

/**
 * Path remapping rules for spec file derivation.
 * Maps US directory segments to spec directory segments for cleaner organization.
 * Applied AFTER persona prefix stripping, BEFORE spec path construction.
 */
const SPEC_PATH_REMAPS: ReadonlyArray<{ readonly from: string; readonly to: string }> = [
  // The footprint story is pinned to the ECOCONCEPTION user-story domain by ADR-013 D7,
  // while its spec belongs to the footprint console tree — neither placement can move.
  { from: 'ecoconception/footprint-telemetry', to: 'footprint/overview' },
  // Merge activity-monitoring into analytics (both are observability)
  { from: 'activity-monitoring/activity-logging', to: 'analytics/activity-logging' },
  // Merge app-schema into api (both are API contract concerns)
  { from: 'app-schema/', to: 'api/' },
  // Flatten single-child nesting
  { from: 'analytics/page-analytics', to: 'analytics' },
  { from: 'notifications/notifications', to: 'notifications' },
  { from: 'internationalization/multi-language-apps', to: 'internationalization' },
  { from: 'pages/media/media-components', to: 'pages/media' },
  { from: 'pages/search/search', to: 'pages/search' },
]

/**
 * Explicit US ID → spec file path overrides.
 *
 * Used when the derived path doesn't match the actual spec file location.
 * This happens when:
 * - Multi-story .md files have specs organized differently than the slug derivation expects
 * - Spec files use different naming conventions than the title slug
 * - Spec files exist in a different directory hierarchy
 */
const SPEC_FILE_OVERRIDES = new Map<string, string>([
  // infrastructure/observability.md: stories whose specs live under
  // specs/cli/observability/ (the observability-export feature is exercised
  // through the CLI-spawned server), so the US-INFRASTRUCTURE-OBSERVABILITY-*
  // ids don't derive their spec paths by slug. Map each explicitly.
  [
    'US-INFRASTRUCTURE-OBSERVABILITY-ERROR-REPORTING',
    'specs/cli/observability/error-reporting.spec.ts',
  ],
  ['US-INFRASTRUCTURE-OBSERVABILITY-LOG-EXPORT', 'specs/cli/observability/log-export.spec.ts'],
  ['US-INFRASTRUCTURE-OBSERVABILITY-METRICS', 'specs/cli/observability/metrics-export.spec.ts'],
  ['US-INFRASTRUCTURE-OBSERVABILITY-TRACING', 'specs/cli/observability/tracing-export.spec.ts'],
  ['US-INFRASTRUCTURE-OBSERVABILITY-PERFORMANCE', 'specs/cli/observability/performance.spec.ts'],
  ['US-INFRASTRUCTURE-OBSERVABILITY-BANNER', 'specs/cli/observability/banner.spec.ts'],
  ['US-INFRASTRUCTURE-OBSERVABILITY-DEFAULT-OFF', 'specs/cli/observability/default-off.spec.ts'],
  // admin/dashboard/auth-endusers.md: user management ships through the global
  // users directory of the operational Data console, so the US's primary spec is
  // data-users.spec.ts, whatever the US file is called.
  ['US-ADMIN-DASHBOARD-AUTH-ENDUSERS', 'specs/admin/dashboard/data-users.spec.ts'],
  // links/automation-link-action.md: the `link` automation action is a story in
  // the LINKS domain (it is where the reservation rule and the output contract
  // are explained) but its spec belongs beside the other action specs, where a
  // reader comparing `link` to `record` or `analytics/track` will look for it.
  // Filing it under specs/links/ would separate it from every sibling it should
  // be read against.
  ['US-LINKS-AUTOMATION-LINK-ACTION', 'specs/automations/actions/link.spec.ts'],
  // ai/agents/definition.md has 2 stories but specs use flat file + separate file
  ['US-AI-AGENTS-DEFINITION-001', 'specs/ai/agents/definition.spec.ts'],
  ['US-AI-AGENTS-DEFINITION-002', 'specs/ai/agents/system-prompt.spec.ts'],
  // ai/agents/index.md single story maps to cross-cutting spec
  ['US-AI-AGENTS-CROSS-CUTTING', 'specs/ai/agents/cross-cutting.spec.ts'],
  // automations/actions/delay.md has 2 stories with separate spec files
  ['US-AUTOMATIONS-ACTIONS-DELAY-001', 'specs/automations/actions/delay.spec.ts'],
  [
    'US-AUTOMATIONS-ACTIONS-DELAY-QUEUE',
    'specs/automations/actions/delay/queue-delay-action.spec.ts',
  ],
  // automations/actions/flow.md single story but spec is in subdirectory
  ['US-AUTOMATIONS-ACTIONS-FLOW', 'specs/automations/actions/flow/stop.spec.ts'],
  // automations/automation-definitions.md has 2 stories with different spec locations
  ['US-AUTOMATIONS-AUTOMATION-DEFINITIONS-001', 'specs/automations/automation-definitions.spec.ts'],
  [
    'US-AUTOMATIONS-AUTOMATION-DEFINITIONS-002',
    'specs/automations/concurrency/parallel-execution.spec.ts',
  ],
  // pages/social/ai-chat.md multi-story with different spec naming
  ['US-PAGES-SOCIAL-AI-CHAT-003', 'specs/pages/social/ai-chat/chat-interaction.spec.ts'],
  ['US-PAGES-SOCIAL-AI-CHAT-004', 'specs/pages/social/ai-chat/chat-error-states.spec.ts'],
  // user-management/admin-invitation-flow.md single story but spec lives next to its
  // peer endpoints (create-user, delete-user, etc.) under admin-user-management/
  [
    'US-USER-MGMT-ADMIN-INVITATION-FLOW',
    'specs/user-management/admin-user-management/invite-user.spec.ts',
  ],
  // design-system/field-types/* — each category has its own subdirectory with a
  // `_contract.spec.ts` covering every field-type in that category as a single
  // batch. The slug-from-title derivation doesn't reach this layout, so each
  // category US is explicitly mapped to its `_contract.spec.ts` file here.
  [
    'US-DESIGN-SYSTEM-FIELD-TYPES-RELATIONAL',
    'specs/design-system/field-types/relational/_contract.spec.ts',
  ],
  ['US-DESIGN-SYSTEM-FIELD-TYPES-MEDIA', 'specs/design-system/field-types/media/_contract.spec.ts'],
  ['US-DESIGN-SYSTEM-FIELD-TYPES-TEXT', 'specs/design-system/field-types/text/_contract.spec.ts'],
  [
    'US-DESIGN-SYSTEM-FIELD-TYPES-NUMERIC',
    'specs/design-system/field-types/numeric/_contract.spec.ts',
  ],
  [
    'US-DESIGN-SYSTEM-FIELD-TYPES-DATE-TIME',
    'specs/design-system/field-types/date-time/_contract.spec.ts',
  ],
  [
    'US-DESIGN-SYSTEM-FIELD-TYPES-SELECTION',
    'specs/design-system/field-types/selection/_contract.spec.ts',
  ],
  ['US-DESIGN-SYSTEM-FIELD-TYPES-USER', 'specs/design-system/field-types/user/_contract.spec.ts'],
  [
    'US-DESIGN-SYSTEM-FIELD-TYPES-ADVANCED',
    'specs/design-system/field-types/advanced/_contract.spec.ts',
  ],
  ['US-DESIGN-SYSTEM-FIELD-TYPES-AI', 'specs/design-system/field-types/ai/_contract.spec.ts'],
  // design-system/scenes/* — like field-types, each scene category has its own
  // subdirectory with a `_contract.spec.ts` covering every scene in that
  // category as a single batch. The slug-from-title derivation doesn't reach
  // this layout, so each category US is explicitly mapped to its
  // `_contract.spec.ts` file here.
  ['US-DESIGN-SYSTEM-SCENES-FORMS', 'specs/design-system/scenes/forms/_contract.spec.ts'],
  ['US-DESIGN-SYSTEM-SCENES-DATA', 'specs/design-system/scenes/data/_contract.spec.ts'],
  ['US-DESIGN-SYSTEM-SCENES-NAVIGATION', 'specs/design-system/scenes/navigation/_contract.spec.ts'],
  ['US-DESIGN-SYSTEM-SCENES-LAYOUTS', 'specs/design-system/scenes/layouts/_contract.spec.ts'],
  // design-system/component-types/* — like field-types and scenes, each
  // category has its own subdirectory. The single category-level US is
  // mapped to its `_contract.spec.ts`. (Per-component theming specs that
  // co-live alongside the contract — e.g. `data-table.spec.ts` — are
  // mapped from their `US-THEMING-ISLANDS-*` IDs below.)
  [
    'US-DESIGN-SYSTEM-COMPONENT-TYPES-CONTENT',
    'specs/design-system/component-types/content/_contract.spec.ts',
  ],
  [
    'US-DESIGN-SYSTEM-COMPONENT-TYPES-CUSTOM',
    'specs/design-system/component-types/custom/_contract.spec.ts',
  ],
  [
    'US-DESIGN-SYSTEM-COMPONENT-TYPES-DATA-GAPS',
    'specs/design-system/component-types/data/_contract.spec.ts',
  ],
  [
    'US-DESIGN-SYSTEM-COMPONENT-TYPES-DISPLAY',
    'specs/design-system/component-types/display/_contract.spec.ts',
  ],
  [
    'US-DESIGN-SYSTEM-COMPONENT-TYPES-FEEDBACK',
    'specs/design-system/component-types/feedback/_contract.spec.ts',
  ],
  [
    'US-DESIGN-SYSTEM-COMPONENT-TYPES-FORM-CONTROLS-GAPS',
    'specs/design-system/component-types/form-controls/_contract.spec.ts',
  ],
  [
    'US-DESIGN-SYSTEM-COMPONENT-TYPES-INTERACTIVE',
    'specs/design-system/component-types/interactive/_contract.spec.ts',
  ],
  [
    'US-DESIGN-SYSTEM-COMPONENT-TYPES-LAYOUT',
    'specs/design-system/component-types/layout/_contract.spec.ts',
  ],
  [
    'US-DESIGN-SYSTEM-COMPONENT-TYPES-NAVIGATION-GAPS',
    'specs/design-system/component-types/navigation/_contract.spec.ts',
  ],
  [
    'US-DESIGN-SYSTEM-COMPONENT-TYPES-OVERLAYS-GAPS',
    'specs/design-system/component-types/overlays/_contract.spec.ts',
  ],
  [
    'US-DESIGN-SYSTEM-COMPONENT-TYPES-SPECIALTY',
    'specs/design-system/component-types/specialty/_contract.spec.ts',
  ],
  [
    'US-DESIGN-SYSTEM-COMPONENT-TYPES-STRUCTURAL',
    'specs/design-system/component-types/structural/_contract.spec.ts',
  ],
  // theming/design-tokens.md — multi-story file (6 stories); its specs are
  // `specs/design-system/foundations/*-tokens.spec.ts`.
  [
    'US-THEMING-DESIGN-TOKENS-001',
    'specs/design-system/foundations/configure-theme-settings.spec.ts',
  ],
  ['US-THEMING-DESIGN-TOKENS-002', 'specs/design-system/foundations/color-tokens.spec.ts'],
  ['US-THEMING-DESIGN-TOKENS-003', 'specs/design-system/foundations/typography-tokens.spec.ts'],
  ['US-THEMING-DESIGN-TOKENS-004', 'specs/design-system/foundations/spacing-tokens.spec.ts'],
  ['US-THEMING-DESIGN-TOKENS-005', 'specs/design-system/foundations/shadow-tokens.spec.ts'],
  ['US-THEMING-DESIGN-TOKENS-006', 'specs/design-system/foundations/border-radius-tokens.spec.ts'],
  // theming/islands/*.md — each single-story file; the specs are
  // `specs/design-system/component-types/<category>/<name>.spec.ts`.
  [
    'US-THEMING-ISLANDS-DATA-TABLE-SURFACE',
    'specs/design-system/component-types/data/data-table.spec.ts',
  ],
  [
    'US-THEMING-ISLANDS-DATA-TABLE-PANELS',
    'specs/design-system/component-types/data/data-table-panels.spec.ts',
  ],
  ['US-THEMING-ISLANDS-DATA-VIEWS', 'specs/design-system/component-types/data/data-views.spec.ts'],
  [
    'US-THEMING-ISLANDS-DISPLAY-WIDGETS',
    'specs/design-system/component-types/display/display-widgets.spec.ts',
  ],
  [
    'US-THEMING-ISLANDS-FORM-CONTROLS',
    'specs/design-system/component-types/form-controls/form-controls.spec.ts',
  ],
  ['US-THEMING-ISLANDS-FORMS-CHAT', 'specs/design-system/component-types/ai/forms-chat.spec.ts'],
  [
    'US-THEMING-ISLANDS-NAVIGATION',
    'specs/design-system/component-types/navigation/navigation.spec.ts',
  ],
  ['US-THEMING-ISLANDS-OVERLAYS', 'specs/design-system/component-types/overlays/overlays.spec.ts'],
  [
    'US-THEMING-ISLANDS-SPECIALTY-COMMENTS',
    'specs/design-system/component-types/specialty/comments.spec.ts',
  ],
  [
    'US-THEMING-ISLANDS-SPECIALTY-COMMENT-COUNT',
    'specs/design-system/component-types/specialty/comment-count.spec.ts',
  ],
  [
    'US-THEMING-ISLANDS-SPECIALTY-PRESENCE-INDICATOR',
    'specs/design-system/component-types/specialty/presence-indicator.spec.ts',
  ],
])

/**
 * Sidecar map: extra spec files legitimately attached to a single user story
 * BEYOND its primary spec file (the one derived from the slug or
 * SPEC_FILE_OVERRIDES). The primary path stays 1-to-1; this map adds N more
 * paths that should be recognised by the orphan-spec-file check.
 *
 * Use when a single US is the canonical owner of architectural-contract
 * smoke tests that live as siblings of the main spec — e.g. DEC-026 contract
 * invariants for US-DESIGN-SYSTEM-FOUNDATIONS, where `foundations.spec.ts`
 * covers the no-override token-rendering contract and the two `contract-*`
 * specs cover the override-channel + override-only-layer contracts.
 *
 * NOTE: the additional spec file STILL participates in the AC-table linkage
 * check (Rule 5) via its spec ID being listed in the owning US's AC table.
 * This sidecar only suppresses the "orphan-spec-file" path-based warning at
 * `scripts/progress/check-progress.ts` Rule 2.
 */
const ADDITIONAL_SPEC_FILES_PER_US = new Map<string, readonly string[]>([
  [
    'US-DESIGN-SYSTEM-FOUNDATIONS',
    [
      'specs/design-system/contract-tenant-override.spec.ts',
      'specs/design-system/contract-without-theme-layer.spec.ts',
    ],
  ],
  // US-ADMIN-DASHBOARD-SHELL owns its primary shell spec plus the SPA
  // (content-only navigation) sidecar: the `ADMIN-DASHBOARD-SHELL-SPA-*` IDs
  // live in the shell US's AC table and are specced in this sibling file.
  ['US-ADMIN-DASHBOARD-SHELL', ['specs/admin/dashboard/shell-spa.spec.ts']],
  ...DESKTOP_BUNDLE_SPEC_FILES,
  // The tracing US owns its primary export spec (tracing-export.spec.ts, in
  // SPEC_FILE_PER_US) plus the per-seam sidecars: the `OBS-TRACE-DB-*`,
  // `OBS-TRACE-AI-*`, and `OBS-TRACE-AUTO-*` IDs live in the tracing US's AC
  // table and are specced in these sibling files (each a `<seam>` child span +
  // duration/count metric on the DB, AI-service, and automation-run seams).
  [
    'US-INFRASTRUCTURE-OBSERVABILITY-TRACING',
    [
      'specs/cli/observability/tracing-db-seam.spec.ts',
      'specs/cli/observability/tracing-ai-seam.spec.ts',
      'specs/cli/observability/tracing-automation-seam.spec.ts',
    ],
  ],
  // theming/islands/*.md multi-island stories whose per-component theming specs
  // are split into sibling files. Each sidecar contains only its parent's
  // numeric spec IDs (already in the parent AC table) plus a *-REGRESSION ID
  // that Rule 6 exempts.
  [
    'US-THEMING-ISLANDS-OVERLAYS',
    [
      'specs/design-system/component-types/overlays/context-menu.spec.ts',
      'specs/design-system/component-types/overlays/hover-card.spec.ts',
    ],
  ],
  [
    'US-THEMING-ISLANDS-NAVIGATION',
    [
      'specs/design-system/component-types/navigation/scroll-area.spec.ts',
      'specs/design-system/component-types/navigation/page-search.spec.ts',
    ],
  ],
  [
    'US-THEMING-ISLANDS-FORMS-CHAT',
    [
      'specs/design-system/component-types/ai/crud-form.spec.ts',
      'specs/design-system/component-types/ai/auth-form.spec.ts',
    ],
  ],
  // numeric `precision` DDL regression guard lives as a sibling of
  // the decimal field spec; the decimal US owns it (its AC table lists the
  // *-REGRESSION id). It is an `eachDialect` cross-dialect guard covering
  // decimal/currency/percentage precision→scale mapping.
  [
    'US-TABLES-FIELD-TYPES-NUMBER-DECIMAL',
    ['specs/tables/field-types/number/numeric-precision.spec.ts'],
  ],
  // FK-typed-PK resolution (FK-015/016), view-backed table ordering (FK-017),
  // and the view-backed rollup-source guard (VIEW-ROLLUP-SOURCE-001) live as
  // siblings of the canonical relationships spec; the constraints/schema-init US
  // owns them (its AC table lists the numeric ids; Rule 6 exempts *-REGRESSION
  // ids). All are cross-dialect (postgres + sqlite) schema-init guards, which is
  // why they sit with the constraints half of the relationships split rather
  // than with the violation-reporting half.
  [
    'US-TABLES-RELATIONSHIPS-CONSTRAINTS',
    [
      'specs/tables/relationship-typed-primary-key-fk.spec.ts',
      'specs/tables/relationship-view-backed-ordering.spec.ts',
      'specs/tables/view-backed-rollup-source.spec.ts',
    ],
  ],
  // The remote-template hardening specs (CLI-INIT-REMOTE-001..005) live in a
  // sibling `commands/` file next to the primary init spec; the init US owns
  // them (its AC table lists the CLI-INIT-REMOTE-* ids; Rule 6 exempts the
  // *-REGRESSION id).
  ['US-CLI-INIT-COMMAND', ['specs/cli/commands/init-remote-template.spec.ts']],
  // The AI-compute refinement US owns its primary spec plus the user-override
  // sidecar: the `APP-TABLES-FIELD-AI-OVERRIDE-*` IDs live in the refinement
  // US's AC table and are specced in this sibling file. The US doc's own
  // blockquote header already names both files.
  [
    'US-TABLES-FIELD-TYPES-AI-AI-COMPUTE-REFINEMENT',
    [
      'specs/tables/field-types/ai/ai-compute-user-override-clears-status.spec.ts',
      // The batch-write baseline guard (APP-TABLES-FIELD-AI-BASELINE-030) is the
      // same DEC-030 contract reached through the bulk route: on SQLite the baseline
      // is merged in-process by a handler rather than by a trigger, so it has to be
      // pinned per write path. The refinement US owns it (its AC table lists the id)
      // and it is `eachDialect`, since one engine cannot see a difference in WHERE
      // the work happens.
      'specs/tables/field-types/ai/ai-compute-baseline-bulk-write.spec.ts',
    ],
  ],
  // RFC 4180 conformance for parseCsv (PARSECSV-006..013) and delimiter quoting
  // for generateCsv (GENERATECSV-014/015) live as siblings of the two primary
  // action specs. Each parent US owns its sibling (its AC table lists the numeric
  // ids; Rule 6 exempts the *-REGRESSION id): the conformance cases are the same
  // action exercised against the grammar's edge shapes, not a separate feature.
  [
    'US-AUTOMATIONS-ACTIONS-FILE-PARSECSV',
    ['specs/automations/actions/file/parse-csv-rfc4180-conformance.spec.ts'],
  ],
  [
    'US-AUTOMATIONS-ACTIONS-FILE-GENERATE-CSV',
    ['specs/automations/actions/file/generate-csv-quoting.spec.ts'],
  ],
  // The batch/upsert write paths for `multi-select` option enforcement
  // (MULTI-SELECT-020..022) live in a sibling of the primary field spec; the
  // multi-select US owns them (its AC table lists the ids). They are the same
  // option rule asserted on the write paths the single-record spec does not
  // reach.
  [
    'US-TABLES-FIELD-TYPES-SELECTION-MULTI-SELECT',
    ['specs/tables/field-types/selection/multi-select-bulk-write-paths.spec.ts'],
  ],
  // The batch permission-parity guard (API-TABLES-RECORDS-BATCH-POST-024) is a
  // sibling of the upsert-parity spec: it asserts the batch routes apply the
  // same field-level permission checks the single-record routes do. The
  // upsert-parity US owns it (its AC table lists the id).
  [
    'US-RECORDS-API-BATCH-OPERATIONS-UPSERT-PARITY',
    ['specs/records-api/batch-operations/batch-permission-parity.spec.ts'],
  ],
])

/**
 * Derive the expected spec file path from a user story file path and section info.
 *
 * Rules:
 * 0. Check explicit override map (SPEC_FILE_OVERRIDES)
 * 1. Strip the persona folder (`PERSONA_FOLDERS` in scripts/lib/user-story-personas.ts)
 * 2. Apply path remapping (merges, flattening)
 * 3. Strip .md extension
 * 4. Single-US file (1 story): specs/{path}.spec.ts
 * 5. Multi-US file (2+ stories): specs/{path}/{slug}.spec.ts
 */
export function deriveExpectedSpecPath(
  usRelativePath: string,
  usSection: { readonly id: string; readonly title: string },
  storyCountInFile: number
): string {
  // Check explicit override map first
  const override = SPEC_FILE_OVERRIDES.get(usSection.id)
  if (override) return override

  // A template's stories map into specs/templates/<slug>/ — see TEMPLATE_STORY_FILE.
  const template = templateStorySlug(usRelativePath)
  if (template !== undefined) {
    if (storyCountInFile <= 1) return `specs/templates/${template}/${template}.spec.ts`
    const title = usSection.title.replace(/^[^:]+:\s*/, '').trim()
    return `specs/templates/${template}/${titleToSlug(title) || 'unnamed'}.spec.ts`
  }

  // Strip the persona folder
  let stripped = stripPersonaFolder(usRelativePath)

  // Apply path remapping
  for (const remap of SPEC_PATH_REMAPS) {
    if (stripped.startsWith(remap.from)) {
      stripped = remap.to + stripped.slice(remap.from.length)
      break
    }
  }

  // Strip .md extension
  const basePath = stripped.replace(/\.md$/, '')

  if (storyCountInFile <= 1) {
    // Single-US file: specs/{path}.spec.ts
    return `specs/${basePath}.spec.ts`
  }

  // Multi-US file: derive slug from title (no numeric prefix — alphabetical ordering)
  const titlePart = usSection.title.replace(/^[^:]+:\s*/, '').trim()
  const slug = titleToSlug(titlePart) || 'unnamed'

  return `specs/${basePath}/${slug}.spec.ts`
}

/**
 * Build US-to-spec mappings from parsed user story files.
 * Each UserStorySection (unique US ID) produces one mapping entry.
 */
function buildUSSpecMappings(
  parsedFiles: readonly UserStoryFileValidation[]
): readonly USSpecMapping[] {
  const mappings: USSpecMapping[] = []

  for (const file of parsedFiles) {
    // Skip files with no stories (preamble-only files like index.md)
    if (file.stories.length === 0) continue

    for (const story of file.stories) {
      // Skip stories without a valid US ID
      if (!story.id.startsWith('US-')) continue

      // Skip stories with zero acceptance criteria (consolidated into another story)
      if (story.specIds.length === 0) continue

      mappings.push({
        usId: story.id,
        usFilePath: file.relativePath,
        usTitle: story.title,
        expectedSpecPath: deriveExpectedSpecPath(
          file.relativePath,
          { id: story.id, title: story.title },
          file.stories.length
        ),
        specIds: story.specIds,
        deferredSpecIds: story.deferredSpecIds,
        regressionOrdinalIds: story.regressionOrdinalIds ?? [],
      })
    }
  }

  return mappings
}

/**
 * Recursively collect all .spec.ts files under a directory.
 * Returns paths relative to project root (e.g., "specs/auth/sign-in.spec.ts").
 */
async function collectAllSpecFiles(dir: string): Promise<string[]> {
  const results: string[] = []
  const projectRoot = process.cwd()

  async function walk(d: string): Promise<void> {
    let entries: string[]
    try {
      entries = await readdir(d)
    } catch {
      return
    }

    for (const name of entries) {
      if (SPEC_EXEMPT_DIRS.has(name)) continue

      const fullPath = join(d, name)
      const entryStat = await stat(fullPath)

      if (entryStat.isDirectory()) {
        await walk(fullPath)
      } else if (name.endsWith('.spec.ts')) {
        results.push(relative(projectRoot, fullPath))
      }
    }
  }

  await walk(dir)
  return results
}

/**
 * Validate US↔Spec file mapping with 6 enforcement rules.
 *
 * All issues are warnings (not errors) to support gradual migration.
 *
 * Rules:
 * 1. Expected spec file exists on disk
 * 2. No orphan spec files without US mapping
 * 3. test.describe() starts with US ID
 * 4. test() names start with valid spec ID
 * 5. Spec IDs in AC table exist in spec file
 * 6. Spec IDs in spec file exist in AC table
 */
async function validateUSSpecMapping(
  mappings: readonly USSpecMapping[],
  allSpecFilePaths: readonly string[]
): Promise<readonly USSpecMappingIssue[]> {
  const issues: USSpecMappingIssue[] = []
  // Built once, and only when a regression row fails to resolve in its own file.
  let regressionIndex: ReadonlyMap<string, string> | undefined
  const globalRegressionIndex = async (): Promise<ReadonlyMap<string, string>> => {
    regressionIndex ??= await buildRegressionIdIndex(allSpecFilePaths, (path) =>
      readFile(join(projectRoot, path), 'utf-8')
    )
    return regressionIndex
  }
  const expectedPaths = new Set(mappings.map((m) => m.expectedSpecPath))
  // Augment with sidecar spec files (architectural-contract attachments).
  // See ADDITIONAL_SPEC_FILES_PER_US for the documented use case.
  for (const mapping of mappings) {
    const extras = ADDITIONAL_SPEC_FILES_PER_US.get(mapping.usId)
    if (extras) {
      for (const path of extras) expectedPaths.add(path)
    }
  }
  const projectRoot = process.cwd()

  // Rule 1: Check expected spec files exist.
  //
  // A failure here is NOT merely "a file is missing": the Rules 3-6 loop below
  // reads the same derived path and `continue`s when the read fails, so a path
  // mismatch silently switches off the describe-label check and both directions
  // of the AC↔spec-ID cross-check for that story. Meanwhile its AC Status column
  // is written from the GLOBAL `passingSpecIds` scan, so the story still reports
  // as covered. The detail string therefore names the checks that did not run.
  for (const mapping of mappings) {
    const fullPath = join(projectRoot, mapping.expectedSpecPath)
    try {
      await stat(fullPath)
    } catch {
      issues.push({
        usId: mapping.usId,
        usFilePath: mapping.usFilePath,
        expectedSpecPath: mapping.expectedSpecPath,
        actualSpecPath: null,
        kind: 'missing-spec-file',
        detail: `${mapping.usId}: Expected spec not found: ${mapping.expectedSpecPath} (Rules 3-6 SKIPPED for this story — describe-label and AC↔spec-ID cross-checks did not run; if the spec lives elsewhere on purpose, add a SPEC_PATH_REMAPS or SPEC_FILE_OVERRIDES entry)`,
      })
    }
  }

  // Rule 2: Check for orphan spec files (not mapped to any US)
  for (const specPath of allSpecFilePaths) {
    if (!expectedPaths.has(specPath)) {
      // Only flag files under specs/ that follow the new convention area
      // Skip fixtures, global setup, containers, etc.
      const parts = specPath.split('/')
      if (parts.length < 2 || parts[0] !== 'specs') continue
      // Skip top-level spec files (fixtures.ts, global-setup.ts)
      if (parts.length === 2 && !parts[1]?.endsWith('.spec.ts')) continue

      issues.push({
        usId: '',
        usFilePath: '',
        expectedSpecPath: specPath,
        actualSpecPath: specPath,
        kind: 'orphan-spec-file',
        detail: `${specPath}: No matching US mapping (orphan)`,
      })
    }
  }

  // Rules 3-6: Content validation for existing spec files
  for (const mapping of mappings) {
    const fullPath = join(projectRoot, mapping.expectedSpecPath)
    let content: string
    try {
      content = await readFile(fullPath, 'utf-8')
    } catch {
      // File doesn't exist — already reported by Rule 1, whose detail string
      // names the checks this `continue` is switching off. Keep the two in sync.
      continue
    }

    // Rule 3: test.describe() must start with US ID
    const describeMatch = content.match(DESCRIBE_PATTERN)
    const describeLabel = describeMatch?.[2]
    if (describeLabel && !describeLabel.startsWith(mapping.usId)) {
      issues.push({
        usId: mapping.usId,
        usFilePath: mapping.usFilePath,
        expectedSpecPath: mapping.expectedSpecPath,
        actualSpecPath: mapping.expectedSpecPath,
        kind: 'describe-missing-us-id',
        detail: `${mapping.usId}: test.describe() should start with "${mapping.usId}:" but found "${describeLabel.slice(0, 60)}"`,
      })
    }

    // Extract all test names from spec file, in file order.
    //
    // Use the SHARED `TEST_PATTERN` / `TEST_FIXME_PATTERN` rather than a private
    // regex. The naive form — `['"`]([^'"`]+)['"`]` — has a character class
    // instead of a backreference as its closing delimiter, and a body that matches
    // newlines: it would truncate titles and report comment prose as a test name
    // missing its spec ID. See the `TEST_PATTERN` header.
    //
    // Note `TEST_PATTERN` does NOT match `test.fixme(` (it requires `(` directly
    // after `test`), so both patterns are needed. The title is group 2, not group
    // 1.
    //
    // No `//`-comment guard is added here, unlike `extractRegressionStepTitles`:
    // the newline exclusion alone already removes every false match across
    // `specs/`.
    const testMatches: Array<{ index: number; title: string }> = []
    for (const pattern of [TEST_PATTERN, TEST_FIXME_PATTERN]) {
      pattern.lastIndex = 0
      let testMatch: RegExpExecArray | null
      while ((testMatch = pattern.exec(content)) !== null) {
        const title = testMatch[2]
        if (title !== undefined) testMatches.push({ index: testMatch.index, title })
      }
    }
    const testNames: string[] = testMatches
      .sort((a, b) => a.index - b.index)
      .map((match) => match.title)

    // Rule 4: test() names must start with a valid spec ID
    for (const testName of testNames) {
      const specIdMatch = testName.match(SPEC_ID_PATTERN)
      if (!specIdMatch) {
        issues.push({
          usId: mapping.usId,
          usFilePath: mapping.usFilePath,
          expectedSpecPath: mapping.expectedSpecPath,
          actualSpecPath: mapping.expectedSpecPath,
          kind: 'test-missing-spec-id',
          detail: `${mapping.usId}: Test name missing spec ID prefix: "${testName.slice(0, 60)}"`,
        })
      }
    }

    // Collect spec IDs found in the file
    const fileSpecIds = new Set<string>()
    for (const testName of testNames) {
      const specIdMatch = testName.match(SPEC_ID_PATTERN)
      if (specIdMatch?.[1]) {
        fileSpecIds.add(specIdMatch[1])
      }
    }

    // A REGRESSION id resolves through a test title (above) OR the opening of a
    // step title inside an `@regression` test: a fold keeps a folded sibling's id
    // alive as a step (`'APP-X-CARD-REGRESSION: …'`, or `'… — APP-X-029: …'` when
    // the story's first step boots) and no user-story row is deleted or
    // re-pointed. Kept apart from `fileSpecIds`, which Rule 6 reads: a step id is
    // not a test id.
    const regressionResolvable = new Set<string>(regressionStepIds(content))

    // Augment fileSpecIds with IDs from any sidecar spec files attached to
    // this US (see ADDITIONAL_SPEC_FILES_PER_US). Without this, Rule 5 would
    // flag AC IDs that legitimately live in a contract-attachment file as
    // "not found in the primary spec file."
    const sidecars = ADDITIONAL_SPEC_FILES_PER_US.get(mapping.usId) ?? []
    for (const sidecarRelPath of sidecars) {
      const sidecarFullPath = join(projectRoot, sidecarRelPath)
      let sidecarContent: string
      try {
        sidecarContent = await readFile(sidecarFullPath, 'utf-8')
      } catch {
        continue
      }
      const sidecarTestRegex = /test(?:\.fixme)?\s*\(\s*['"`]([^'"`]+)['"`]/g
      const ownTests = sidecarTestsFor(mapping.usId, sidecarRelPath, sidecarContent)
      let sidecarTestMatch
      while ((sidecarTestMatch = sidecarTestRegex.exec(ownTests)) !== null) {
        const sidecarSpecIdMatch = sidecarTestMatch[1]?.match(SPEC_ID_PATTERN)
        if (sidecarSpecIdMatch?.[1]) fileSpecIds.add(sidecarSpecIdMatch[1])
      }
      for (const id of regressionStepIds(sidecarContent)) regressionResolvable.add(id)
    }

    // Rule 5: Spec IDs in AC table must exist in spec file.
    // A base regression ID in the AC table (`<PREFIX>-REGRESSION`, no ordinal)
    // is satisfied either by that exact test ID OR by any split parallel
    // regression sibling (`<PREFIX>-REGRESSION-1`/`-2`/`-3`).
    //
    // Deferred ACs (marked `[ ]` in the user-story AC table) are skipped:
    // they are documentation-only per the strict-fixme convention and are
    // intentionally absent from the spec file. See
    // specs/account/account-deletion.spec.ts:171 for the rationale.
    const deferredSet = new Set(mapping.deferredSpecIds)
    const resolvable = new Set<string>([...fileSpecIds, ...regressionResolvable])
    // Base, named-family (`…-CARD-REGRESSION`) and ordinal (`…-REGRESSION-N`)
    // rows go through ONE rule, and an unresolved one is REPORT-ONLY while the
    // one-regression-per-file folds are in flight (`globalRegressionIndex`
    // says whether the id exists in ANY spec file).
    for (const acSpecId of [...mapping.specIds, ...mapping.regressionOrdinalIds]) {
      if (deferredSet.has(acSpecId) || !isRegressionId(acSpecId)) continue
      const baseRegressionMatch = acSpecId.match(/^(.+-REGRESSION)$/)
      const satisfiedBySplitRegression =
        baseRegressionMatch !== null &&
        [...resolvable].some((id) => id.startsWith(`${baseRegressionMatch[1]}-`))
      if (resolvable.has(acSpecId) || satisfiedBySplitRegression) continue
      const elsewhere = (await globalRegressionIndex()).get(acSpecId)
      issues.push({
        usId: mapping.usId,
        usFilePath: mapping.usFilePath,
        expectedSpecPath: mapping.expectedSpecPath,
        actualSpecPath: mapping.expectedSpecPath,
        kind: 'ac-regression-id-unresolved',
        detail:
          `${mapping.usId}: AC regression id "${acSpecId}" opens no test or regression step title in ` +
          `${mapping.expectedSpecPath}` +
          (elsewhere === undefined
            ? ' — and none in any spec file'
            : ` — it lives in ${elsewhere}`),
      })
    }
    for (const acSpecId of mapping.specIds) {
      if (deferredSet.has(acSpecId) || isRegressionId(acSpecId)) continue
      if (!fileSpecIds.has(acSpecId)) {
        issues.push({
          usId: mapping.usId,
          usFilePath: mapping.usFilePath,
          expectedSpecPath: mapping.expectedSpecPath,
          actualSpecPath: mapping.expectedSpecPath,
          kind: 'ac-spec-id-not-in-file',
          detail: `${mapping.usId}: AC spec ID "${acSpecId}" not found in ${mapping.expectedSpecPath}`,
        })
      }
    }

    // Rule 6: Spec IDs in spec file must exist in AC table
    // REGRESSION tests are architectural artifacts (combined workflow tests), not individual acceptance criteria
    const acSpecIdSet = new Set(mapping.specIds)
    for (const fileSpecId of fileSpecIds) {
      if (isRegressionSpecId(fileSpecId)) continue
      if (!acSpecIdSet.has(fileSpecId)) {
        issues.push({
          usId: mapping.usId,
          usFilePath: mapping.usFilePath,
          expectedSpecPath: mapping.expectedSpecPath,
          actualSpecPath: mapping.expectedSpecPath,
          kind: 'spec-id-not-in-ac',
          detail: `${mapping.usId}: Spec ID "${fileSpecId}" in file but not in AC table of ${mapping.usFilePath}`,
        })
      }
    }
  }

  return issues
}

// ─── Discriminated Union Variant Coverage ──────────────────────────────────

export interface DiscriminatedUnionInfo {
  readonly schemaPath: string
  readonly discriminator: string
  readonly variants: readonly string[]
  readonly modelDir: string
  readonly specDir: string
}

interface VariantCoverageIssue {
  readonly variant: string
  readonly expectedSpecFile: string
  readonly detail: string
}

/**
 * Expand every branch that is itself a bare union into its own branches.
 *
 * `Schema.Union([A, B])` where `A` is already a discriminated union publishes as
 * `anyOf: [{ anyOf: [A1, A2, ...] }, B]`: the outer list has two branches and
 * neither carries the discriminator itself. The component template schema is
 * the case in point — the full discriminated union of
 * component types sits beside a looser branch for a template that declares
 * `inputs` — and without the flattening `components` would not be
 * recognised as a union at all. A branch with its own `properties` is a variant,
 * never a wrapper, so only property-less unions are expanded.
 */
function flattenUnionBranches(
  branches: readonly Record<string, unknown>[],
  defs: Record<string, unknown>,
  depth = 0
): readonly Record<string, unknown>[] {
  return branches.flatMap((branch) => {
    const resolved = resolveSchemaRef(branch, defs)
    const nested = (resolved['anyOf'] ?? resolved['oneOf']) as Record<string, unknown>[] | undefined
    if (depth < 4 && Array.isArray(nested) && !resolved['properties']) {
      return flattenUnionBranches(nested, defs, depth + 1)
    }
    return [branch]
  })
}

/**
 * The literal values a discriminator property admits, or null when it is not a
 * literal (or a union of literals) at all.
 *
 * Effect Schema encodes a Literal as `const` or a one-value `enum`, inline or
 * hoisted to `$defs` behind a `$ref` once the same literal schema is reused
 * elsewhere. `Schema.Literals([...])` publishes as an `anyOf` of those.
 */
function discriminatorLiterals(
  prop: Record<string, unknown>,
  defs: Record<string, unknown>
): readonly string[] | null {
  const resolved = resolveSchemaRef(prop, defs)
  const constVal = resolved['const']
  if (typeof constVal === 'string') return [constVal]
  const enumVal = resolved['enum']
  if (Array.isArray(enumVal) && enumVal.length > 0 && enumVal.every((v) => typeof v === 'string')) {
    return enumVal as string[]
  }
  const nested = (resolved['anyOf'] ?? resolved['oneOf']) as Record<string, unknown>[] | undefined
  if (Array.isArray(nested) && nested.length > 0) {
    const values: string[] = []
    for (const entry of nested) {
      const literal = discriminatorLiterals(entry, defs)
      if (!literal) return null
      values.push(...literal)
    }
    return values
  }
  return null
}

/**
 * Detect the discriminator property and extract variant values from a set of union branches.
 * Returns null if the branches don't form a discriminated union.
 *
 * A branch whose discriminator admits SEVERAL literals is a catch-all beside the
 * variants (the template-with-inputs branch: `type` is any component type). It
 * names no variant of its own, so it is admitted only when every literal it
 * admits is already a variant's; one admitting a value no variant carries means
 * the branches are not a discriminated union on that property. Reading a
 * multi-literal `enum` as its first entry alone would report one variant where
 * there are none.
 */
function detectDiscriminator(
  rawBranches: readonly Record<string, unknown>[],
  defs: Record<string, unknown>
): { discriminator: string; values: readonly string[] } | null {
  const branches = flattenUnionBranches(rawBranches, defs)
  // Try common discriminator property names
  for (const candidate of ['type', 'operator', 'kind']) {
    const values: string[] = []
    const catchAll: string[][] = []
    let allHaveConst = true

    for (const branch of branches) {
      const resolved = resolveSchemaRef(branch, defs)
      const props = resolved['properties'] as Record<string, Record<string, unknown>> | undefined
      const discProp = props?.[candidate]
      const literals = discProp ? discriminatorLiterals(discProp, defs) : null
      if (!literals) {
        allHaveConst = false
        break
      }
      if (literals.length === 1) values.push(literals[0] as string)
      else catchAll.push([...literals])
    }

    const known = new Set(values)
    const catchAllCovered = catchAll.every((literals) => literals.every((v) => known.has(v)))

    if (allHaveConst && values.length > 0 && catchAllCovered) {
      // For two-level discriminators (type + operator), group by type
      if (candidate === 'type') {
        const uniqueTypes = [...new Set(values)]
        return { discriminator: candidate, values: uniqueTypes }
      }
      return { discriminator: candidate, values }
    }
  }

  return null
}

/**
 * Recursively walk the JSON Schema to find all discriminated unions.
 * Records each union with its variant values and expected model/spec directory paths.
 */
export function findDiscriminatedUnions(
  nodeSchema: Record<string, unknown>,
  defs: Record<string, unknown>,
  schemaPrefix: string,
  modelBaseDir: string,
  specBaseDir: string,
  results: DiscriminatedUnionInfo[],
  expandingDefs: Set<string>,
  depth = 0
): void {
  // Prevent infinite recursion on deeply nested or recursive schemas
  if (depth > 8) return

  const ref = schemaRefOf(nodeSchema)
  const defKey = ref?.replace(/^#\/\$defs\//, '')
  if (defKey) {
    if (expandingDefs.has(defKey)) return
    expandingDefs.add(defKey)
  }

  const resolved = resolveSchemaRef(nodeSchema, defs)
  const properties = resolved['properties'] as Record<string, Record<string, unknown>> | undefined

  if (properties) {
    for (const [propName, propSchema] of Object.entries(properties)) {
      const kebabName = camelToKebab(propName)
      const childModelDir = join(modelBaseDir, kebabName)
      const childSpecDir = join(specBaseDir, kebabName)
      const childPrefix = schemaPrefix ? `${schemaPrefix}.${propName}` : propName

      // Resolve the property, THEN peel the Effect 4 optionality wrapper.
      //
      // Without the peel this walk found ZERO discriminated unions (measured;
      // an anyOf-aware walk finds 5). Every optional property is published as
      // `anyOf: [X, null]`, so `propResolved['items']` was undefined — skipping
      // the array-union branch — while `directBranches` matched the WRAPPER,
      // found no discriminator in it, and, being truthy, also suppressed the
      // `if (!directBranches)` recursion below. Three failures from one missing
      // unwrap, and all three are silent: `validateVariantCoverage` consumes
      // this list, so an empty list means "every union variant has a spec file"
      // is asserted over nothing at all.
      const propResolved = stripOptionalNull(resolveSchemaRef(propSchema, defs), defs)

      // Check if property is an array with union items
      if (propResolved['type'] === 'array' || propResolved['items']) {
        const items = propResolved['items'] as Record<string, unknown> | undefined
        if (items) {
          const itemRef = resolveSchemaRef(items, defs)
          const branches = (itemRef['anyOf'] ?? itemRef['oneOf']) as
            Record<string, unknown>[] | undefined

          if (branches) {
            const disc = detectDiscriminator(branches, defs)
            if (disc) {
              results.push({
                schemaPath: childPrefix,
                discriminator: disc.discriminator,
                variants: disc.values,
                modelDir: childModelDir,
                specDir: childSpecDir,
              })
            }
          }

          // Recurse into items properties (for non-union items)
          const itemRefKey = schemaRefOf(items)?.replace(/^#\/\$defs\//, '')
          if (itemRefKey && !expandingDefs.has(itemRefKey)) {
            expandingDefs.add(itemRefKey)
            const itemResolved = resolveSchemaDeep(items, defs)
            if (itemResolved['properties']) {
              findDiscriminatedUnions(
                itemResolved,
                defs,
                childPrefix,
                childModelDir,
                childSpecDir,
                results,
                expandingDefs,
                depth + 1
              )
            }
            expandingDefs.delete(itemRefKey)
          } else if (!itemRefKey) {
            const itemResolved = resolveSchemaDeep(items, defs)
            if (itemResolved['properties']) {
              findDiscriminatedUnions(
                itemResolved,
                defs,
                childPrefix,
                childModelDir,
                childSpecDir,
                results,
                expandingDefs,
                depth + 1
              )
            }
          }
        }
      }

      // Check if property is a direct union (not array)
      const directBranches = (propResolved['anyOf'] ?? propResolved['oneOf']) as
        Record<string, unknown>[] | undefined
      if (directBranches) {
        const disc = detectDiscriminator(directBranches, defs)
        if (disc) {
          results.push({
            schemaPath: childPrefix,
            discriminator: disc.discriminator,
            variants: disc.values,
            modelDir: childModelDir,
            specDir: childSpecDir,
          })
        }
      }

      // Recurse into object properties (with cycle detection via $ref tracking)
      if (!directBranches) {
        // Track $ref before resolving to prevent infinite recursion on recursive schemas
        const propRef = schemaRefOf(propSchema)
        const propDefKey = propRef?.replace(/^#\/\$defs\//, '')
        if (propDefKey && expandingDefs.has(propDefKey)) continue // Skip cycle
        if (propDefKey) expandingDefs.add(propDefKey)

        const deepResolved = resolveSchemaDeep(propSchema, defs)
        if (deepResolved['properties']) {
          findDiscriminatedUnions(
            deepResolved,
            defs,
            childPrefix,
            childModelDir,
            childSpecDir,
            results,
            expandingDefs,
            depth + 1
          )
        }

        if (propDefKey) expandingDefs.delete(propDefKey)
      }
    }
  }

  if (defKey) {
    expandingDefs.delete(defKey)
  }
}

/**
 * Validate that each discriminated union variant has a dedicated spec file.
 * Checks for files matching the variant's kebab-case name with optional suffixes.
 */
async function validateVariantCoverage(
  unions: readonly DiscriminatedUnionInfo[],
  issues: VariantCoverageIssue[]
): Promise<void> {
  for (const union of unions) {
    // Check if spec directory exists
    let specFiles: string[]
    try {
      specFiles = await readdir(union.specDir)
    } catch {
      // Directory doesn't exist — all variants are missing (but this is already
      // covered by the variant coverage check, so skip to avoid duplicate warnings)
      continue
    }

    // Build set of spec file base names (strip .spec.ts and common suffixes)
    const specBaseNames = new Set(
      specFiles
        .filter((f) => f.endsWith('.spec.ts'))
        .map((f) => {
          let base = f.replace(/\.spec\.ts$/, '')
          // Strip common suffixes: -field, -trigger, -action, -strategy, -connection
          base = base.replace(/-(field|trigger|action|strategy|connection)$/, '')
          return base
        })
    )

    // Also include base names with full names (for exact match)
    const specFullNames = new Set(
      specFiles.filter((f) => f.endsWith('.spec.ts')).map((f) => f.replace(/\.spec\.ts$/, ''))
    )

    for (const variant of union.variants) {
      const kebabVariant = camelToKebab(variant)

      // Check for match: exact name, without suffix, or with suffix
      const hasMatch =
        specBaseNames.has(kebabVariant) ||
        specFullNames.has(kebabVariant) ||
        specFullNames.has(`${kebabVariant}-field`) ||
        specFullNames.has(`${kebabVariant}-trigger`) ||
        specFullNames.has(`${kebabVariant}-action`) ||
        specFullNames.has(`${kebabVariant}-strategy`)

      if (!hasMatch) {
        issues.push({
          variant,
          expectedSpecFile: `specs/app/${relative(join(process.cwd(), 'specs/app'), union.specDir)}/${kebabVariant}.spec.ts`,
          detail: `Union "${union.schemaPath}" variant "${variant}" has no spec file (expected: ${kebabVariant}.spec.ts)`,
        })
      }
    }
  }
}

/**
 * Convert camelCase property names to kebab-case filesystem names.
 * e.g., "borderRadius" → "border-radius", "emailTemplates" → "email-templates"
 */
function camelToKebab(str: string): string {
  return str.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)
}

/**
 * Canonical key for a schema DOMAIN, used by the property-coverage pass.
 *
 * The two sides of that pass spell a domain differently: a coverage entry's
 * domain is the first segment of an AppSchema DOT-PATH, so it is camelCase
 * (`systemSources`), while a user story's schema reference names the DIRECTORY,
 * which is kebab-case by the layout law (`system-sources`, as
 * `DOMAIN_PROPERTY_SLUGS` in `eslint/layout.ts` declares). Both sides go through
 * THIS function rather than one being coerced at the lookup, so the covered-
 * domain sets cannot drift out of step with the probe that reads them.
 *
 * `camelToKebab` is idempotent on an already-kebab name, which is what makes
 * applying it to the directory side a safe no-op rather than a second spelling
 * to keep in sync.
 */
function coverageDomainKey(domain: string): string {
  return camelToKebab(domain)
}

/**
 * Convert kebab-case filesystem names to camelCase schema keys.
 * e.g., "border-radius" → "borderRadius", "email-templates" → "emailTemplates"
 */
function kebabToCamel(str: string): string {
  return str.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase())
}

/**
 * Resolve a JSON Schema $ref to the actual definition.
 * Effect Schema wraps types in $defs with $ref pointers.
 */
function resolveSchemaRef(
  schema: Record<string, unknown>,
  defs: Record<string, unknown>
): Record<string, unknown> {
  const ref = schemaRefOf(schema)
  if (ref && defs) {
    const defKey = ref.replace(/^#\/\$defs\//, '')
    return (defs[defKey] as Record<string, unknown>) ?? schema
  }
  return schema
}

/**
 * Remove the OPTIONALITY wrapper Effect 4 puts around `Schema.optional(X)`,
 * without disturbing a genuine union.
 *
 * This is deliberately NOT `resolveSchemaDeep`. That helper answers "what one
 * type does this property effectively have", so it returns the FIRST
 * substantive branch — which is exactly wrong for a caller whose question is
 * "is this property a discriminated union", since collapsing `[A, B]` to `A`
 * destroys the thing being looked for.
 *
 * Safe because the wrapper is always arity 2. Measured over the whole published
 * JSON Schema (`schemas/app.json`): every `anyOf` containing a
 * `{ type: 'null' }` branch has exactly two branches, and ZERO optional unions
 * are emitted flattened as `[A, B, null]`. A genuine optional union is therefore
 * `[{ $ref: Union_NN }, null]`, and stripping the null branch hands the union
 * back intact rather than picking a member of it. The `!== 1` guard keeps that
 * true if the emitted shape ever does flatten: an ambiguous branch list is
 * returned untouched instead of being silently narrowed.
 */
export function stripOptionalNull(
  schema: Record<string, unknown>,
  defs: Record<string, unknown>
): Record<string, unknown> {
  const branches = (schema['anyOf'] ?? schema['oneOf']) as Record<string, unknown>[] | undefined
  if (!Array.isArray(branches)) return schema

  const substantive = branches.filter((branch) => branch?.['type'] !== 'null')
  if (substantive.length !== 1) return schema

  const only = substantive[0]
  return only === undefined ? schema : resolveSchemaRef(only, defs)
}

/**
 * Fully resolve a JSON Schema property through $ref and anyOf/oneOf wrappers.
 * Effect Schema wraps optional properties as anyOf: [actualType, { type: ... }].
 * Returns the resolved schema node with its effective type.
 */
function resolveSchemaDeep(
  propSchema: Record<string, unknown>,
  defs: Record<string, unknown>
): Record<string, unknown> {
  const resolved = resolveSchemaRef(propSchema, defs)

  // Handle anyOf/oneOf (Effect optional wraps as anyOf with actual type + undefined marker)
  const union = (resolved['anyOf'] ?? resolved['oneOf']) as Record<string, unknown>[] | undefined
  if (union) {
    for (const variant of union) {
      const r = resolveSchemaRef(variant, defs)
      const variantType = r['type'] as string | undefined
      // Skip undefined/null variants — find the substantive type
      if (variantType === 'object' || variantType === 'array' || r['properties'] || r['items']) {
        return r
      }
      if (variantType && variantType !== 'null') {
        return r
      }
    }
    // If no clear winner, return first non-empty variant
    const first = union[0]
    if (first) {
      return resolveSchemaRef(first, defs)
    }
  }

  return resolved
}

/**
 * Determine the effective type of a resolved JSON Schema node.
 * Returns 'object' for structs, 'array' for arrays, 'simple' for primitives.
 */
function getEffectiveSchemaType(
  propSchema: Record<string, unknown>,
  defs: Record<string, unknown>
): 'object' | 'array' | 'simple' {
  const resolved = resolveSchemaDeep(propSchema, defs)

  // Array type: only classify as 'array' (expect folder) if items have properties
  // Simple arrays like Schema.Array(Schema.String) stay 'simple' (inline in parent)
  if (resolved['type'] === 'array' || resolved['items']) {
    const items = resolved['items'] as Record<string, unknown> | undefined
    if (items) {
      const resolvedItems = resolveSchemaDeep(items, defs)
      if (resolvedItems['properties'] || resolvedItems['anyOf'] || resolvedItems['oneOf']) {
        return 'array'
      }
    }
    return 'simple'
  }

  // Object type: only classify as 'object' (expect file) if it has properties
  if (resolved['type'] === 'object' || resolved['properties']) {
    if (resolved['properties']) return 'object'
    return 'simple'
  }

  return 'simple'
}

/**
 * Check whether a schema property (before deep resolution) is a discriminated union
 * of object types. This indicates the property's folder contains variant files rather
 * than one-property-per-file, so we should not recurse into variant-internal properties.
 */
export function isObjectUnionSchema(
  propSchema: Record<string, unknown>,
  defs: Record<string, unknown>
): boolean {
  const rawResolved = resolveSchemaRef(propSchema, defs)
  const rawUnion = (rawResolved['anyOf'] ?? rawResolved['oneOf']) as
    Record<string, unknown>[] | undefined
  if (!rawUnion || rawUnion.length < 2) return false
  // A union is an "object union" if at least 2 variants resolve to object types
  let objectCount = 0
  for (const v of rawUnion) {
    const rv = resolveSchemaRef(v as Record<string, unknown>, defs)
    if (rv['properties'] || rv['type'] === 'object') objectCount++
    if (objectCount >= 2) return true
  }
  return false
}

/**
 * Determine whether a complex schema property is small enough to be defined inline
 * in its parent file (e.g., index.ts or table.ts) rather than requiring its own file.
 *
 * A property is considered "inlineable" if the total number of leaf properties
 * (recursively counted through nested objects) is below INLINE_LEAF_THRESHOLD.
 * This handles cases like `permissions: { storage: { sign, upload, delete } }` where
 * the intermediate object is small but technically "complex."
 *
 * Array properties with complex items are never inlineable (they represent collections
 * that warrant their own folder).
 *
 * This prevents false positive "expected file but found missing" warnings for small
 * nested structs like `darkColors`, `permissions.storage`, `rateLimit`, etc.
 */
const INLINE_LEAF_THRESHOLD = 8

function isInlineableProperty(
  propSchema: Record<string, unknown>,
  defs: Record<string, unknown>
): boolean {
  const leafCount = countLeafProperties(propSchema, defs, 0)
  // -1 signals "not inlineable" (e.g., array with complex items or too deep)
  return leafCount >= 0 && leafCount < INLINE_LEAF_THRESHOLD
}

/**
 * Recursively count leaf (simple-type) properties in a schema node.
 * Returns -1 if the schema contains structures that should never be inlined
 * (e.g., arrays with complex items, or discriminated unions).
 */
function countLeafProperties(
  propSchema: Record<string, unknown>,
  defs: Record<string, unknown>,
  depth: number
): number {
  if (depth > 4) return -1 // Too deeply nested to be inlineable

  const resolved = resolveSchemaDeep(propSchema, defs)

  // Records (type: object without explicit properties) are always inlineable
  if (resolved['type'] === 'object' && !resolved['properties']) return 0

  // Arrays: count the leaf properties of the array items
  if (resolved['type'] === 'array' || resolved['items']) {
    const items = resolved['items'] as Record<string, unknown> | undefined
    if (items) {
      const itemResolved = resolveSchemaDeep(items, defs)
      // Discriminated unions in array items → not inlineable
      if (itemResolved['anyOf'] || itemResolved['oneOf']) return -1
      // Recursively count item properties
      if (itemResolved['properties']) {
        return countLeafProperties(items as Record<string, unknown>, defs, depth + 1)
      }
    }
    return 0 // Simple array (e.g., string[])
  }

  const properties = resolved['properties'] as Record<string, Record<string, unknown>> | undefined
  if (!properties) return 0

  let total = 0
  for (const subSchema of Object.values(properties)) {
    const subType = getEffectiveSchemaType(subSchema, defs)
    if (subType === 'simple') {
      total++
    } else {
      const subCount = countLeafProperties(subSchema, defs, depth + 1)
      if (subCount < 0) return -1 // Propagate "not inlineable"
      total += subCount
    }
    if (total >= INLINE_LEAF_THRESHOLD) return total // Early exit
  }

  return total
}

/**
 * Recursively validate that the filesystem structure within a folder mirrors
 * the JSON Schema structure. Rules:
 * - object-type property → should be a .ts file (not a folder)
 * - array-type property → should be a folder (not just a .ts file)
 * - simple-type property (string, boolean, number) → skip (inline in parent)
 * - inlineable property (few simple sub-props) → skip (inline in parent file)
 *
 * Recurses into folders to validate deeper levels.
 */
async function validateDeepStructure(
  nodeSchema: Record<string, unknown>,
  fsDir: string,
  defs: Record<string, unknown>,
  schemaPrefix: string,
  issues: DeepStructureIssue[]
): Promise<void> {
  const properties = nodeSchema['properties'] as Record<string, Record<string, unknown>> | undefined
  if (!properties) return

  for (const [propName, propSchema] of Object.entries(properties)) {
    const effectiveType = getEffectiveSchemaType(propSchema, defs)
    if (effectiveType === 'simple') continue

    // Skip properties small enough to be defined inline in the parent file
    if (isInlineableProperty(propSchema, defs)) continue

    const kebabName = camelToKebab(propName)
    const schemaPath = schemaPrefix ? `${schemaPrefix}.${propName}` : propName
    const filePath = join(fsDir, `${kebabName}.ts`)
    const folderPath = join(fsDir, kebabName)

    const fileExists = await access(filePath)
      .then(() => true)
      .catch(() => false)
    const folderExists = await access(folderPath)
      .then(() => true)
      .catch(() => false)

    // Accept either file or folder for any non-simple property.
    // Both are valid: simple schemas use a file, complex/union schemas use a folder.
    // Only flag if NEITHER file nor folder exists.
    if (!fileExists && !folderExists) {
      // Check if this property has a known subdirectory alias (e.g. chart/kpi/gallery sub-schemas)
      const aliasPath = DEEP_STRUCTURE_SUBDIR_ALIASES.get(kebabName)
      const aliasExists = aliasPath
        ? await access(join(fsDir, aliasPath))
            .then(() => true)
            .catch(() => false)
        : false

      if (!aliasExists) {
        // Check cross-reference directories (e.g. components/ → pages/components/)
        const crossRefDirs = CROSS_REFERENCE_DIRS.get(fsDir) ?? []
        let foundInCrossRef = false
        for (const altDir of crossRefDirs) {
          const altFile = await access(join(altDir, `${kebabName}.ts`))
            .then(() => true)
            .catch(() => false)
          const altFolder = await access(join(altDir, kebabName))
            .then(() => true)
            .catch(() => false)
          const altAlias = aliasPath
            ? await access(join(altDir, aliasPath))
                .then(() => true)
                .catch(() => false)
            : false
          if (altFile || altFolder || altAlias) {
            foundInCrossRef = true
            break
          }
        }

        if (!foundInCrossRef) {
          issues.push({
            schemaPath,
            fsPath: `src/domain/models/app/${relative(APP_SCHEMA_DIR, fsDir)}/`,
            propertyName: propName,
            expectedType: effectiveType === 'array' ? 'folder' : 'file',
            actualType: 'missing' as 'file' | 'folder',
          })
        }
      }
    }

    // Recurse into folder if it exists to validate deeper levels
    if (folderExists) {
      // If the raw schema (before resolution) is a discriminated union of objects,
      // skip recursion — variant-internal properties belong to variant files, not
      // to sibling files in the parent directory. The variant coverage check (step 9)
      // already validates that variant files exist.
      if (isObjectUnionSchema(propSchema, defs)) continue

      const resolved = resolveSchemaDeep(propSchema, defs)
      if (effectiveType === 'array') {
        const items = resolved['items'] as Record<string, unknown> | undefined
        if (items) {
          // Also check if the array items form a discriminated union
          if (isObjectUnionSchema(items as Record<string, unknown>, defs)) continue
          const itemResolved = resolveSchemaDeep(items, defs)
          if (itemResolved['properties']) {
            await validateDeepStructure(itemResolved, folderPath, defs, schemaPath, issues)
          }
        }
      } else if (resolved['properties']) {
        await validateDeepStructure(resolved, folderPath, defs, schemaPath, issues)
      }
    }
  }
}

/**
 * Properties whose schema files live in organizational subdirectories rather than
 * directly in the parent folder. Maps kebab-cased property name to the relative
 * path (from the parent folder) where the file or folder actually lives.
 *
 * This handles the pattern where ComponentSchema has flat properties like xAxis,
 * chartAggregate, etc., but the TypeScript files are organized into chart/, kpi/,
 * gallery/ subdirectories for maintainability.
 */
const DEEP_STRUCTURE_SUBDIR_ALIASES = new Map<string, string>([
  // Chart properties (components/chart/)
  ['x-axis', 'chart/axis.ts'],
  ['y-axis', 'chart/axis.ts'],
  ['series', 'chart/series'],
  ['legend', 'chart/legend.ts'],
  ['tooltip', 'chart/tooltip.ts'],
  ['chart-aggregate', 'chart/aggregate.ts'],
  // KPI properties (components/kpi/)
  ['kpi-aggregate', 'kpi/aggregate.ts'],
  ['trend', 'kpi/trend.ts'],
  ['kpi-format', 'kpi/format.ts'],
  ['thresholds', 'kpi/thresholds'],
  ['sparkline', 'kpi/sparkline.ts'],
  // Gallery properties (components/gallery/)
  ['grid-columns', 'gallery/grid-columns.ts'],
  ['gallery-card', 'gallery/card.ts'],
  // Meta aliases (pages/meta/) — backward-compat schema keys pointing to canonical files
  ['twitter-card', 'twitter.ts'],
])

/**
 * Cross-reference directories: when a deep-structure or name-mirroring check
 * fails for a property in directory A, also look in directory B.
 *
 * This handles the pattern where `ComponentTemplateSchema` (in components/)
 * extends `BaseComponentFieldsSchema` which imports property types from
 * `pages/components/`. The JSON Schema shows these as `components.*` properties
 * but the actual TypeScript files live in `pages/components/`.
 *
 * Maps absolute directory paths to an array of alternative directories to check.
 */
const CROSS_REFERENCE_DIRS = new Map<string, readonly string[]>([
  [join(APP_SCHEMA_DIR, 'components'), [join(APP_SCHEMA_DIR, 'pages', 'components')]],
])

/**
 * Files/dirs exempt from name mirroring validation (always allowed in any schema folder).
 *
 * In addition to this explicit set, any file matching `*-validation.ts` is exempt by
 * PATTERN (see `isNameMirroringExempt`): cross-cutting validator files are never schema
 * properties, so new ones can be added without touching this list. Do NOT add individual
 * `*-validation.ts` entries here — the pattern already covers them.
 */
const EXEMPT_FILENAMES = new Set([
  'index.ts',
  'index.test.ts',
  'app.ts',
  // Composition schemas: define reusable schemas imported by sibling/parent schemas.
  // Not direct schema properties, but structural building blocks of the parent's schema.
  'language-config.ts', // Array item definition for languages.supported
  'reference.ts', // ComponentReference used by both components and sections
  'template.ts', // TemplateString used by triggers, actions, and connections
  'conditions.ts', // ConditionGroup used by triggers and actions
  'definition.ts', // AgentDefinition fields spread into parent AgentSchema
  'base-component-fields.ts', // BaseComponentFieldsSchema spread into ComponentTemplateSchema
  // Composition schemas: schema files referenced by user stories that are building blocks
  // of parent schemas, not direct AppSchema properties. Add entries here when the filesystem
  // contains helper schemas that don't map 1:1 to a parent schema property.
  'digest-config.ts', // DigestConfigSchema used by channels/email variant
  'group-reference.ts', // Cross-cutting `group:` prefix helper, not a schema property
  'requires-email.ts', // appRequiresEmail predicate over App — derived check, not a schema property
  'is-public.ts', // isPublicPage predicate over Page — derived check, not a schema property
  'has-page-search.ts', // hasPageSearchComponent predicate over App — derived check, not a schema property
  'public-pages.ts', // getPublicPagePaths helper over App.pages — derived list, not a schema property
])

/**
 * Returns true if a directory entry is exempt from name mirroring validation.
 *
 * Exempt when either:
 * - the name is in the explicit `EXEMPT_FILENAMES` set, OR
 * - the name matches the `*-validation.ts` pattern — cross-cutting validator files are
 *   never schema properties, so they are exempt by pattern (avoids per-file edits to
 *   `EXEMPT_FILENAMES` when new validators are added).
 */
function isNameMirroringExempt(name: string): boolean {
  return EXEMPT_FILENAMES.has(name) || name.endsWith('-validation.ts')
}

/**
 * Read the set of local file/dir base names that a directory's `index.ts`
 * re-exports (via `export * from './x'` or `export { ... } from './x'`).
 *
 * Used by the name-mirroring orphan check to skip files that are NOT part of
 * the domain's public surface. A file only re-exported from `index.ts` is a
 * schema-property candidate; a file that the barrel deliberately omits (e.g.
 * a derived-helper like `anti-spam-defaults.ts`, consumed only by the
 * application/presentation layers) is not a schema property and must not be
 * flagged as an orphan.
 *
 * Returns `undefined` when the directory has no `index.ts` (callers then fall
 * back to the prior unconditional orphan check).
 *
 * THREE re-export spellings, not one. The pattern read `export * from` and
 * `export { … } from` only, so a module the barrel publishes as **types**
 * (`export type { … } from './x'`) was invisible — and a file the check cannot
 * see is a file the check silently stops making claims about, which is the
 * failure mode this whole helper exists to avoid in the other direction.
 * `languages/translations.ts` was published exactly that way and was never
 * walked. `export * as ns from` is accepted for the same reason: it publishes
 * the module just as plainly.
 */
export async function getIndexReexportedBaseNames(fsDir: string): Promise<Set<string> | undefined> {
  let body: string
  try {
    body = await readFile(join(fsDir, 'index.ts'), 'utf-8')
  } catch {
    return undefined // No index.ts — caller keeps existing behavior.
  }

  const names = new Set<string>()
  const reexportPathRe =
    /export\s+(?:type\s+)?(?:\*(?:\s+as\s+\w+)?|\{[^}]*\})\s+from\s+['"](\.[^'"]+)['"]/g
  for (const m of body.matchAll(reexportPathRe)) {
    const rel = m[1]
    if (!rel) continue
    // Take the final path segment as the re-exported entry's base name.
    // `./anti-spam` → `anti-spam`; `./fields` → `fields`; `./fields/index` → `index`.
    const base = rel.split('/').pop()
    if (base) names.add(base)
  }
  return names
}

/**
 * Singularise an English plural directory name.
 *
 * The prior spelling was `name.replace(/s$/, '')`, which is right for the
 * regular plural and silently wrong for every other one — `indexes` became
 * `indexe`, a name no file can have, so the array-item exemption it computes
 * could never fire for that folder. A rule that cannot match is not a strict
 * rule, it is an absent one.
 *
 * Four cases, narrowest first: consonant + `-ies` → `-y`; the `-es` plural of a
 * sibilant stem (`x`/`s`/`sh`/`ch`/`z`) → drop `es`; a `-ss` ending is not a
 * plural at all (`css`, `address`) and is returned untouched; otherwise drop a
 * trailing `s`. A name that is already singular comes back unchanged.
 */
export function singularizeFolderName(name: string): string {
  if (/[^aeiou]ies$/.test(name)) return name.replace(/ies$/, 'y')
  if (/(?:x|s|sh|ch|z)es$/.test(name)) return name.replace(/es$/, '')
  if (name.endsWith('ss')) return name
  if (name.endsWith('s')) return name.slice(0, -1)
  return name
}

/**
 * Kebab-case a PascalCase `$defs` key. `camelToKebab` prefixes a leading
 * capital with a `-`, which is correct for a camelCase property name and wrong
 * for a type name: `ActionTemplate` → `-action-template`.
 */
function pascalToKebab(str: string): string {
  return camelToKebab(str).replace(/^-/, '')
}

/** The `$defs` key a schema node points at, if it is a bare `$ref`. */
function schemaRefDefName(schema: Record<string, unknown>): string | undefined {
  const ref = schemaRefOf(schema)
  if (typeof ref !== 'string') return undefined
  const key = ref.replace(/^#\/\$defs\//, '')
  return key === ref ? undefined : key
}

/**
 * What the directory being walked IS, in schema terms — set by whichever
 * recursion branch descended into it, and `undefined` at the root.
 *
 * The distinction is load-bearing, which is why this is a discriminated union
 * rather than the bare `parentFolderName` string it replaces. An `object`
 * directory is the home of ONE schema node and may compose it in a file named
 * after itself; an `array-item` directory is the home of a REPEATED node and
 * may not — its composer is named after the item. Collapsing the two would
 * bless `tables/tables.ts` and `pages/pages.ts`, the array wrappers this gate
 * is meant to keep reporting.
 */
type NameMirroringFolderNode =
  | { readonly kind: 'object'; readonly name: string }
  | { readonly kind: 'array-item'; readonly name: string; readonly itemDefName?: string }

/**
 * The names a directory's own composer file may legitimately carry, beyond the
 * schema keys of the node it holds.
 *
 * A composer defines the directory's node itself rather than one of that
 * node's children, so it can never mirror a key at its own level; the only
 * names the key check would accept are the node's CHILD names, which would be
 * false.
 *
 * - **object folder** → `<dir>.ts` (`design/design.ts`, `auth/auth.ts`,
 *   `pages/meta/meta.ts` — the house shape `analytics/`, `admin/` and `env/`
 *   already use), plus its singular, so a plural folder holding one node may
 *   read `languages/language.ts`.
 * - **array-item folder** → the singular of the folder (`tables/table.ts`),
 *   the kebab of the item schema's own `$defs` key when it has one — an
 *   IDENTITY match, which is how `actions/action-template.ts` is accepted for
 *   defining `ActionTemplate` while the folder's own singular `action` belongs
 *   to an unrelated inner schema — and the qualified
 *   `<enclosing-singular>-<singular>` form, which exists because a folder whose
 *   singular is `index` cannot use it: `index.ts` is the barrel (a `tables/indexes/`
 *   folder would read `table-index.ts`; no schema folder takes this form today).
 *
 * `enclosingFolderName` is the kebab name of the directory one level up, used
 * only for that qualified form.
 */
export function acceptedCompositionNames(
  folderNode: NameMirroringFolderNode | undefined,
  enclosingFolderName?: string
): ReadonlySet<string> {
  const names = new Set<string>()
  if (!folderNode) return names

  if (folderNode.kind === 'object') {
    names.add(folderNode.name)
    names.add(singularizeFolderName(folderNode.name))
    return names
  }

  const singular = singularizeFolderName(folderNode.name)
  names.add(singular)
  if (folderNode.itemDefName) names.add(pascalToKebab(folderNode.itemDefName))
  if (enclosingFolderName) {
    names.add(`${singularizeFolderName(enclosingFolderName)}-${singular}`)
  }
  return names
}

/**
 * Recursively validate that file/folder names in a directory mirror the JSON Schema
 * property names at that level. Checks both directions:
 * - Schema key → filesystem: every non-simple property should have a matching file/folder
 * - Filesystem → schema key: every file/folder should correspond to a schema property
 *
 * Exempt entries: index.ts, *.test.ts, _shared/, shared/, common/
 */
export async function validateNameMirroring(
  nodeSchema: Record<string, unknown>,
  fsDir: string,
  defs: Record<string, unknown>,
  schemaPrefix: string,
  issues: NameMirroringIssue[],
  isUnionParent = false,
  folderNode?: NameMirroringFolderNode
): Promise<void> {
  const properties = nodeSchema['properties'] as Record<string, Record<string, unknown>> | undefined
  if (!properties) return

  // Build a map of expected kebab-case names → schema property info
  const expectedNames = new Map<string, { propName: string; type: 'object' | 'array' | 'simple' }>()
  for (const [propName, propSchema] of Object.entries(properties)) {
    const effectiveType = getEffectiveSchemaType(propSchema, defs)
    expectedNames.set(camelToKebab(propName), { propName, type: effectiveType })
  }

  // Read actual directory entries
  let dirListing: string[]
  try {
    dirListing = await readdir(fsDir)
  } catch {
    return // Directory doesn't exist — already caught by top-level validation
  }

  // Classify each entry as file or directory
  const actualEntries: { name: string; kebabName: string; isDir: boolean }[] = []
  for (const name of dirListing) {
    if (isNameMirroringExempt(name)) continue
    if (name.endsWith('.test.ts') || name.endsWith('.test.tsx')) continue

    const entryStat = await stat(join(fsDir, name))
    const isDir = entryStat.isDirectory()
    const kebabName = camelToKebab(isDir ? name : name.replace(/\.ts$/, ''))
    actualEntries.push({ name, kebabName, isDir })
  }

  // Direction 1: Check each filesystem entry has a matching schema key
  // Skip orphan detection entirely when inside a discriminated union parent folder —
  // union variant files/folders don't map to schema properties, they map to oneOf/anyOf branches
  if (!isUnionParent) {
    // The names this directory's own composer file may carry — the folder's own
    // name for an object node, the item's singular / identity / qualified name
    // for an array node. See `acceptedCompositionNames`.
    const compositionNames = acceptedCompositionNames(folderNode, basename(dirname(fsDir)))

    // Only files/dirs re-exported from this directory's `index.ts` are part of
    // the domain's public schema surface. A file the barrel deliberately omits
    // (e.g. a derived-helper like `anti-spam-defaults.ts`) is not a schema
    // property and must not be flagged as an orphan. When there is no
    // `index.ts`, this is `undefined` and the check is skipped (prior behavior).
    const reexportedBaseNames = await getIndexReexportedBaseNames(fsDir)

    for (const entry of actualEntries) {
      if (!expectedNames.has(entry.kebabName)) {
        // Exempt the directory's composer (e.g. tables/table.ts defines the
        // Table schema; design/design.ts defines the Design schema).
        if (compositionNames.has(entry.kebabName)) continue

        // Skip files not part of the public barrel surface (not re-exported).
        const entryBaseName = entry.isDir ? entry.name : entry.name.replace(/\.ts$/, '')
        if (reexportedBaseNames && !reexportedBaseNames.has(entryBaseName)) continue

        const camelName = kebabToCamel(entry.kebabName)
        const schemaPath = schemaPrefix ? `${schemaPrefix}.${camelName}` : camelName
        issues.push({
          schemaPath,
          fsPath: `src/domain/models/app/${relative(APP_SCHEMA_DIR, join(fsDir, entry.name))}`,
          kind: 'orphan',
          name: entry.name,
          detail: `"${entry.name}" has no matching schema key "${camelName}" in ${schemaPrefix || 'AppSchema'}`,
        })
      }
    }
  }

  // Direction 2: Check each non-simple schema key has a matching filesystem entry
  const actualKebabNames = new Set(actualEntries.map((e) => e.kebabName))

  // Also collect names from cross-reference directories (e.g. components/ → pages/components/)
  const crossRefDirs = CROSS_REFERENCE_DIRS.get(fsDir) ?? []
  const crossRefKebabNames = new Set<string>()
  for (const altDir of crossRefDirs) {
    try {
      const altListing = await readdir(altDir)
      for (const name of altListing) {
        if (isNameMirroringExempt(name)) continue
        if (name.endsWith('.test.ts') || name.endsWith('.test.tsx')) continue
        const altStat = await stat(join(altDir, name))
        const kebab = altStat.isDirectory() ? name : name.replace(/\.ts$/, '')
        crossRefKebabNames.add(kebab)
      }
    } catch {
      // Cross-ref dir doesn't exist — skip
    }
  }

  for (const [kebabName, info] of expectedNames) {
    if (info.type === 'simple') continue // Simple types live inline in the parent

    // Skip properties small enough to be defined inline in the parent file
    const propSchema = properties[info.propName]
    if (propSchema && isInlineableProperty(propSchema, defs)) continue

    if (!actualKebabNames.has(kebabName) && !crossRefKebabNames.has(kebabName)) {
      // Check subdir aliases (e.g., twitterCard → twitter.ts via alias twitter-card → twitter.ts)
      const aliasPath = DEEP_STRUCTURE_SUBDIR_ALIASES.get(kebabName)
      let foundViaAlias = false
      if (aliasPath) {
        // Check local directory first
        const localAliasExists = await access(join(fsDir, aliasPath))
          .then(() => true)
          .catch(() => false)
        if (localAliasExists) {
          foundViaAlias = true
        } else {
          // Then check cross-reference directories
          for (const altDir of crossRefDirs) {
            const altAliasExists = await access(join(altDir, aliasPath))
              .then(() => true)
              .catch(() => false)
            if (altAliasExists) {
              foundViaAlias = true
              break
            }
          }
        }
      }

      if (!foundViaAlias) {
        const schemaPath = schemaPrefix ? `${schemaPrefix}.${info.propName}` : info.propName
        issues.push({
          schemaPath,
          fsPath: `src/domain/models/app/${relative(APP_SCHEMA_DIR, fsDir)}/`,
          kind: 'missing',
          name: kebabName,
          detail: `Schema key "${info.propName}" has no matching ${info.type === 'array' ? 'folder' : 'file'} "${kebabName}" in ${relative(APP_SCHEMA_DIR, fsDir)}/`,
        })
      }
    }
  }

  // Recurse into subdirectories that match schema properties
  for (const entry of actualEntries) {
    if (!entry.isDir) continue
    const info = expectedNames.get(entry.kebabName)
    if (!info) continue

    const propSchema = properties[info.propName]
    if (!propSchema) continue

    const resolved = resolveSchemaDeep(propSchema, defs)
    const folderPath = join(fsDir, entry.name)

    if (info.type === 'array') {
      // Array → recurse into items' properties
      const items = resolved['items'] as Record<string, unknown> | undefined
      if (items) {
        const itemRef = resolveSchemaRef(items, defs)
        const itemResolved = resolveSchemaDeep(items, defs)
        // Check for discriminated union on the RAW item (before resolveSchemaDeep strips anyOf)
        const isDiscriminatedUnion = !!(itemRef['anyOf'] || itemRef['oneOf'])
        if (itemResolved['properties'] && !isDiscriminatedUnion) {
          const childPrefix = schemaPrefix ? `${schemaPrefix}.${info.propName}` : info.propName
          await validateNameMirroring(itemResolved, folderPath, defs, childPrefix, issues, false, {
            kind: 'array-item',
            name: entry.kebabName,
            // The item schema's own `$defs` key, when it has one — the identity
            // an item module may be named after. Anonymous inline items (e.g.
            // `tables.indexes`) have none and the rule stays inert for them.
            itemDefName: schemaRefDefName(items),
          })
        } else if (isDiscriminatedUnion) {
          // For discriminated unions, skip orphan detection — children are union variants
          const childPrefix = schemaPrefix ? `${schemaPrefix}.${info.propName}` : info.propName
          await validateNameMirroring(
            { properties: {} },
            folderPath,
            defs,
            childPrefix,
            issues,
            true,
            {
              kind: 'array-item',
              name: entry.kebabName,
            }
          )
        }
      }
    } else if (info.type === 'object') {
      // Check if the raw (pre-resolution) schema is a discriminated union
      // resolveSchemaDeep picks the first variant, hiding the union structure.
      //
      // EFFECT 4 — this was a second, LOOSER copy of `isObjectUnionSchema`, and
      // the difference IS the bug: it asked whether SOME branch is an object,
      // where the union question is whether at least TWO are. Under v4 every
      // optional object is `anyOf: [{…object…}, { type: 'null' }]`, which
      // satisfies "some" and made `theme`, `languages`, `auth`, `llms` and
      // `palette` (measured, top level alone) look like unions. A union parent
      // is then walked with `{ properties: {} }` and `isUnionParent = true` —
      // orphan detection OFF — so the mirroring check quietly stopped inspecting
      // those folders rather than reporting anything about them.
      //
      // One notion of "object union", not two that disagree.
      const isObjectUnion = isObjectUnionSchema(propSchema, defs)

      if (isObjectUnion) {
        // Discriminated union of objects — skip orphan detection for children
        const childPrefix = schemaPrefix ? `${schemaPrefix}.${info.propName}` : info.propName
        await validateNameMirroring(
          { properties: {} },
          folderPath,
          defs,
          childPrefix,
          issues,
          true,
          {
            kind: 'object',
            name: entry.kebabName,
          }
        )
      } else if (resolved['properties']) {
        // Regular object → recurse into properties. The folder is the home of
        // ONE node, so `<dir>.ts` composing it is legitimate — this branch
        // passed nothing at all before, which is why six composers had no
        // accepted name available.
        const childPrefix = schemaPrefix ? `${schemaPrefix}.${info.propName}` : info.propName
        await validateNameMirroring(resolved, folderPath, defs, childPrefix, issues, false, {
          kind: 'object',
          name: entry.kebabName,
        })
      }
    }
  }
}

/**
 * Classify a JSON Schema property as "simple" (just a .ts file) or "complex" (needs a folder).
 * Simple properties resolve to a plain string type with no nested structure.
 * Complex properties have nested properties, items, anyOf/oneOf, or $ref to complex defs.
 *
 * EFFECT 4 — resolve through the optional wrapper, not just through `$ref`.
 *
 * v4 publishes `Schema.optional(X)` as `anyOf: [X, { type: 'null' }]`, so an
 * OPTIONAL scalar does not carry `type` at the node's top level. Reading
 * `resolved['type']` would find `undefined` for every optional scalar and
 * classify it COMPLEX — i.e. "this property needs a folder": a permanent false
 * error for `version` and `description`, in a list whose job is to make a really
 * missing folder visible.
 *
 * So it goes through `resolveSchemaDeep`, the anyOf-aware resolver every other
 * step of `validateSchemaStructure` applies to the same `propSchema`: one notion
 * of "resolved", not two.
 */
export function isSimpleSchemaProperty(
  propSchema: Record<string, unknown>,
  defs?: Record<string, unknown>
): boolean {
  const resolved = resolveSchemaDeep(propSchema, defs ?? {})

  // Simple if it's a primitive scalar (string/boolean/number/integer) with no
  // nested properties or array items — such a property lives as a single file
  // (e.g. `name.ts`, `version.ts`, `description.ts`), not a folder.
  const resolvedType = resolved['type']
  const isScalarType =
    typeof resolvedType === 'string' &&
    ['string', 'boolean', 'number', 'integer'].includes(resolvedType)
  if (isScalarType && !resolved['properties'] && !resolved['items']) {
    return true
  }

  return false
}

/**
 * Validate that src/domain/models/app/ folder structure mirrors AppSchema properties.
 *
 * Rules:
 * 1. Every "complex" AppSchema property (non-string) must have a matching folder
 * 2. Each matching folder must have an index.ts entry point
 * 3. No orphan folders (folders that don't correspond to any AppSchema property)
 * 4. _shared/ folder is exempt (utility folder, not a schema property)
 */
async function validateSchemaStructure(): Promise<{
  issues: StoryValidationIssue[]
  result: SchemaStructureResult
}> {
  const issues: StoryValidationIssue[] = []

  // 1. Extract AppSchema top-level properties from JSON Schema
  const jsonSchema = generateAppJsonSchema() as Record<string, unknown>
  const defs = jsonSchema['$defs'] as Record<string, unknown> | undefined

  // Resolve root $ref (Effect JSON Schema wraps in $defs with a $ref at root)
  let rootSchema = jsonSchema
  const rootRef = jsonSchema['$ref'] as string | undefined
  if (rootRef && defs) {
    const defKey = rootRef.replace(/^#\/\$defs\//, '')
    rootSchema = (defs[defKey] as Record<string, unknown>) ?? jsonSchema
  }

  const props = rootSchema['properties'] as Record<string, unknown> | undefined
  const schemaPropertyNames = props ? Object.keys(props) : []

  // 2. Read the actual folder structure
  const entries = await readdir(APP_SCHEMA_DIR, { withFileTypes: true })
  const folders = entries.filter((e) => e.isDirectory()).map((e) => e.name)

  // 3. Classify properties as simple (file-only) vs complex (needs folder)
  const simpleFileProperties = schemaPropertyNames.filter((prop) => {
    const propSchema = props?.[prop] as Record<string, unknown> | undefined
    if (!propSchema) return false
    return isSimpleSchemaProperty(propSchema, defs)
  })
  const complexProperties = schemaPropertyNames.filter((p) => !simpleFileProperties.includes(p))

  // 4. Check: every complex property must have a matching folder
  const missingFolders: string[] = []
  for (const prop of complexProperties) {
    if (!folders.includes(camelToKebab(prop))) {
      missingFolders.push(prop)
      issues.push({
        file: 'src/domain/models/app/',
        severity: 'error',
        message: `AppSchema property "${prop}" has no matching folder in src/domain/models/app/`,
      })
    }
  }

  // 5. Check: each matching folder must have an index.ts
  const missingIndexFiles: string[] = []
  for (const folder of folders) {
    try {
      await access(join(APP_SCHEMA_DIR, folder, 'index.ts'))
    } catch {
      missingIndexFiles.push(folder)
      issues.push({
        file: `src/domain/models/app/${folder}/`,
        severity: 'error',
        message: `Folder "${folder}" is missing index.ts entry point`,
      })
    }
  }

  // 6. Check: no orphan folders (folder without matching AppSchema property)
  const orphanFolders: string[] = []
  for (const folder of folders) {
    if (!schemaPropertyNames.map(camelToKebab).includes(folder)) {
      orphanFolders.push(folder)
      issues.push({
        file: `src/domain/models/app/${folder}/`,
        severity: 'warning',
        message: `Folder "${folder}" does not correspond to any AppSchema property (orphan)`,
      })
    }
  }

  // 7. Deep structure validation: recursively check object=file, array=folder at ALL levels
  const deepIssues: DeepStructureIssue[] = []

  // For each top-level complex property that has a folder, recurse into it
  for (const prop of complexProperties) {
    const folder = folders.includes(prop) ? prop : null
    if (!folder) continue

    const propSchema = props?.[prop] as Record<string, unknown> | undefined
    if (!propSchema) continue

    const resolved = resolveSchemaDeep(propSchema, defs ?? {})
    const folderPath = join(APP_SCHEMA_DIR, folder)

    if (resolved['type'] === 'array' || resolved['items']) {
      // Array property → folder contains the array items definition
      // Recurse into the items' properties
      const items = resolved['items'] as Record<string, unknown> | undefined
      if (items) {
        const itemResolved = resolveSchemaDeep(items, defs ?? {})
        if (itemResolved['properties']) {
          await validateDeepStructure(itemResolved, folderPath, defs ?? {}, prop, deepIssues)
        }
      }
    } else if (resolved['properties']) {
      // Object property → folder contains sub-property files
      await validateDeepStructure(resolved, folderPath, defs ?? {}, prop, deepIssues)
    }
  }

  // Convert deep issues to StoryValidationIssue format (warning — drift between schema and filesystem)
  for (const di of deepIssues) {
    issues.push({
      file: di.fsPath,
      severity: 'warning',
      message: `Deep structure mismatch: "${di.propertyName}" is ${di.expectedType === 'file' ? 'object' : 'array'} type → expected ${di.expectedType} but found ${di.actualType} (${di.schemaPath})`,
    })
  }

  // 8. Name mirroring: recursively check that file/folder names match schema key names
  const nameMirroringIssues: NameMirroringIssue[] = []
  await validateNameMirroring(rootSchema, APP_SCHEMA_DIR, defs ?? {}, '', nameMirroringIssues)

  // Convert name mirroring issues to StoryValidationIssue format (warning — drift between schema and filesystem)
  for (const ni of nameMirroringIssues) {
    issues.push({
      file: ni.fsPath,
      severity: 'warning',
      message: `Name mirroring: ${ni.detail}`,
    })
  }

  // 9. Discriminated union variant coverage
  const discriminatedUnions: DiscriminatedUnionInfo[] = []
  findDiscriminatedUnions(
    rootSchema,
    defs ?? {},
    '',
    APP_SCHEMA_DIR,
    SPEC_APP_DIR,
    discriminatedUnions,
    new Set()
  )

  const variantCoverageIssues: VariantCoverageIssue[] = []
  await validateVariantCoverage(discriminatedUnions, variantCoverageIssues)

  for (const vi of variantCoverageIssues) {
    issues.push({
      file: vi.expectedSpecFile,
      severity: 'warning',
      message: `Variant coverage: ${vi.detail}`,
    })
  }

  return {
    issues,
    result: {
      appSchemaProperties: schemaPropertyNames,
      folders,
      simpleFileProperties,
      missingFolders,
      orphanFolders,
      missingIndexFiles,
      deepIssues,
      nameMirroringIssues,
      discriminatedUnions,
      variantCoverageIssues,
    },
  }
}

/**
 * Build a map from each parent dot-path to the SET of its immediate child
 * segment names, derived from a flat collection of dot-paths.
 *
 * Used to compute structural fingerprints for schema-coverage canonicalization
 * (see {@link computeSchemaPathFingerprint}).
 */
export function buildImmediateChildrenMap(paths: Iterable<string>): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>()
  for (const path of paths) {
    const dot = path.lastIndexOf('.')
    if (dot < 0) continue
    const parent = path.slice(0, dot)
    const segment = path.slice(dot + 1)
    let set = map.get(parent)
    if (!set) {
      set = new Set<string>()
      map.set(parent, set)
    }
    set.add(segment)
  }
  return map
}

/**
 * Structural fingerprint of a dot-path: an IDENTITY component plus the sorted
 * set of its immediate child segment names. Two dot-paths that point at the same
 * sub-schema share a fingerprint.
 *
 * This is the canonicalization key of the schema coverage (see
 * {@link validatePropertyUsCoverage}): `JSONSchema.make(AppSchema)` enumerates
 * the SAME logical field at many structurally-identical mirror positions, so a
 * field documented ONCE must count as covered at ALL of them.
 *
 * ## Two sources of identity, in order of strength
 *
 * 1. **The `$ref` target**, when `refTargets` carries one for this path. The
 *    schema is then stating outright that the position holds a named `$def`, and
 *    every other position holding that def is the same sub-schema. No heuristic
 *    is involved.
 * 2. **The last path segment**, otherwise, because most positions are inlined
 *    rather than `$ref`'d.
 *
 * The `$ref` half exists because the segment half cannot see a common case:
 * `design.components` is a closed `Schema.Struct` over the 85 engine component types,
 * EVERY key holding the same `Schema.optional(ComponentStyleSchema)`. Their last
 * segments (`button`, `dialog`, `data-table`, …) all differ, so the segment key alone
 * would make 85 copies of one shape look like 85 distinct undocumented fields, each
 * demanding its own YAML example.
 *
 * Deliberately NOT done: dropping the segment and keying on shape alone. Two
 * unrelated fields that happen to have the same child-key set would then merge,
 * which is the failure mode the segment guards against. A `$ref` cannot merge
 * unrelated fields, because sharing a `$def` IS the definition of being the same
 * schema.
 *
 * Collision note for the segment half: two genuinely-distinct fields collide
 * only when they share the exact last segment AND the exact immediate child-key
 * set — a strong signal of a shared Effect Schema struct. The co-located unit
 * test locks both directions.
 *
 * The two keys are never used as ALTERNATIVES — see
 * {@link buildCoverageEquivalenceClasses}, which joins on either, because the
 * `$ref` key on its own would also SPLIT groups the segment key merges (the
 * schema generator emits `ViewFilterNode` and `ViewFilterNode_4` for one logical
 * shape, `Action` and `Union_89` for another).
 */
export function computeSchemaPathFingerprint(
  path: string,
  immediateChildren: ReadonlyMap<string, ReadonlySet<string>>,
  refTargets?: ReadonlyMap<string, string>
): string {
  const refTarget = refTargets?.get(path)
  const identity = refTarget === undefined ? path.slice(path.lastIndexOf('.') + 1) : `#${refTarget}`
  const children = [...(immediateChildren.get(path) ?? [])].sort().join(',')
  return `${identity}::{${children}}`
}

/**
 * Assign each path a coverage-equivalence class: paths are joined whenever they
 * agree on ANY of the keys `keysOf` returns for them, transitively.
 *
 * ## Why a union and not a single better key
 *
 * There are two usable identities for a schema position — its structural
 * fingerprint (last segment + immediate children) and its `$ref` target — and
 * NEITHER dominates the other:
 *
 * - The fingerprint misses the 85 same-shaped keys of `design.components`, whose
 *   last segments all differ. That is the false positive this exists to kill.
 * - The `$ref` target misses nothing there, but it SPLITS four groups the
 *   fingerprint correctly merges, because the generator emits numbered duplicate
 *   defs for one logical shape: `ViewFilterNode` / `ViewFilterNode_4`,
 *   `SharedFilterBinding` / `SharedFilterBinding_1`, `ConditionGroup` /
 *   `Union_305`, `Action` / `Union_89`. Each split would resurrect a coverage
 *   unit that is already documented under its twin — trading one class of false
 *   positive for another.
 *
 * Joining on either key is coarser than both, so this can only ever MERGE units.
 * That property is what makes the change safe to land: it cannot introduce a
 * coverage warning that did not exist before.
 *
 * Chaining is real and intended (`a ~ b` by fingerprint, `b ~ c` by `$ref` puts
 * all three in one class), which is why the caller partitions by canonical domain
 * FIRST: an out-of-domain intermediary must not be able to join two positions
 * that the domain split is meant to keep apart.
 *
 * @returns path -> class representative. A path with no keys maps to itself.
 */
export function buildCoverageEquivalenceClasses(
  paths: readonly string[],
  keysOf: (path: string) => readonly string[]
): Map<string, string> {
  const parent = new Map<string, string>()

  const find = (node: string): string => {
    let root = node
    while (parent.get(root) !== undefined && parent.get(root) !== root) {
      root = parent.get(root) as string
    }
    // Path compression, so a long chain does not make later lookups quadratic.
    let cursor = node
    while (parent.get(cursor) !== undefined && parent.get(cursor) !== cursor) {
      const next = parent.get(cursor) as string
      parent.set(cursor, root)
      cursor = next
    }
    return root
  }

  const join = (a: string, b: string): void => {
    if (parent.get(a) === undefined) parent.set(a, a)
    if (parent.get(b) === undefined) parent.set(b, b)
    const rootA = find(a)
    const rootB = find(b)
    if (rootA !== rootB) parent.set(rootB, rootA)
  }

  for (const path of paths) {
    const node = `path\0${path}`
    if (parent.get(node) === undefined) parent.set(node, node)
    for (const key of keysOf(path)) join(node, `key\0${key}`)
  }

  return new Map(paths.map((path) => [path, find(`path\0${path}`)]))
}

/**
 * Canonical coverage domain used for deduplication keying.
 *
 * Paths under `pages.components.*` enumerate the SAME component vocabulary as the
 * top-level `components` domain (mechanism 2 below — `pages[].components[]`
 * re-embeds the component union), so they share the `components` bucket: a
 * component field undocumented in BOTH is counted ONCE (under `components`), not
 * once per domain. All other paths keep their own top-level domain.
 */
function canonicalCoverageDomain(path: string, topLevelDomain: string): string {
  return path.startsWith('pages.components.') ? 'components' : topLevelDomain
}

/**
 * Collapse coverage entries so each distinct (canonical-domain,
 * structural-fingerprint) counts ONCE, keeping the shortest (then
 * lexicographically first) dot-path as the representative.
 *
 * Without this, the schema's mirror positions of a single field each inflate the
 * coverage count. The three mirror mechanisms `JSONSchema.make(AppSchema)`
 * produces are:
 *   1. Recursive `children.*` self-mirror — a container component's `children`
 *      re-contains the whole component union, so `components.<x>.children.<f>`
 *      mirrors `components.<f>` (collapsed by the shared fingerprint).
 *   2. `pages.components.*` mirror — the component union re-appears under
 *      `pages[].components[]`, so `pages.components.<f>` mirrors `components.<f>`
 *      (collapsed by {@link canonicalCoverageDomain} + the shared fingerprint).
 *   3. Union-branch prefix merge — union branches are walked at the SAME prefix,
 *      so a field carried by one branch (e.g. `onSuccess.status`) surfaces under
 *      every action-bearing nesting (collapsed by the shared fingerprint).
 *   4. Enumerated same-`$ref` siblings — a closed `Schema.Struct` over an
 *      enumerated key set holds ONE sub-schema at every key, so the schema emits
 *      the same `$ref` 85 times under `design.components`. These are NOT mirrors
 *      of one position; they are one shape at many DIFFERENT names, which is why
 *      the last-segment key could not see them (collapsed by the `$ref` half of
 *      {@link computeSchemaPathFingerprint}).
 * All four yield positions that share a fingerprint, so they collapse to a single
 * coverage unit here.
 */
export function dedupeCoverageEntriesByFingerprint(
  entries: readonly PropertyCoverageEntry[],
  fingerprintOf: (path: string) => string
): PropertyCoverageEntry[] {
  const canonical = new Map<string, PropertyCoverageEntry>()
  for (const entry of entries) {
    const key = JSON.stringify([
      canonicalCoverageDomain(entry.path, entry.topLevelDomain),
      fingerprintOf(entry.path),
    ])
    const existing = canonical.get(key)
    if (existing === undefined) {
      canonical.set(key, entry)
      continue
    }
    const entrySegments = entry.path.split('.').length
    const existingSegments = existing.path.split('.').length
    const isShorter =
      entrySegments < existingSegments ||
      (entrySegments === existingSegments && entry.path < existing.path)
    if (isShorter) canonical.set(key, entry)
  }
  return [...canonical.values()]
}

/**
 * Three-dimensional schema ↔ user story coverage validation.
 *
 * Checks every structural AppSchema property against three dimensions:
 * 1. YAML: Does it appear in any user story ```yaml config block?
 * 2. AC:   Does a user story file referencing the owning model dir have acceptance criteria?
 * 3. Ref:  Does any user story's Implementation References point to the owning model dir?
 *
 * Coverage levels:
 * - Full (all 3):    no issue emitted
 * - Partial (1–2):   severity 'warning' listing missing dimensions
 * - None (0):        severity 'error'
 *
 * Record-type paths (accept arbitrary keys) are YAML-only; AC and Ref are treated as covered.
 *
 * YAML coverage is keyed on the terminal-node structural FINGERPRINT
 * ({@link computeSchemaPathFingerprint}), not the raw dot-path, so a field
 * documented once counts as covered across all its mirror positions, and each
 * distinct field is counted once ({@link dedupeCoverageEntriesByFingerprint}).
 */
/**
 * The paths that have at least one child — every path that is a dot-aligned
 * proper prefix of another path in the same set.
 *
 * Derived from ANCESTOR PREFIXES rather than by a self-join, and the difference
 * is not a micro-optimisation. A self-join —
 * `allPathsArray.filter((p) => allPathsArray.some((o) => o.startsWith(`${p}.`)))`
 * — is O(n^2). At the tens of thousands of schema paths AppSchema derives, that
 * is minutes of `startsWith` calls for one `validatePropertyUsCoverage` call.
 *
 * The two formulations are EQUAL, not merely similar. `other.startsWith(`${path}.`)`
 * says exactly "path is a dot-aligned proper prefix of other", so the self-join
 * keeps the members of `allPathsArray` that are a proper prefix of some member —
 * which is `allPathsArray` intersected with the set of ALL dot-aligned proper
 * prefixes. Collecting those prefixes directly and intersecting yields the same
 * set in time linear in the total number of path segments.
 *
 * `check-progress.test.ts` pins the equivalence against the original self-join
 * on the real schema, so a future edit cannot quietly change which paths are
 * considered structural.
 */
export const buildStructuralPathsSet = (allPathsArray: readonly string[]): ReadonlySet<string> => {
  const ancestors = new Set<string>()
  for (const path of allPathsArray) {
    let cut = path.indexOf('.')
    while (cut !== -1) {
      ancestors.add(path.slice(0, cut))
      cut = path.indexOf('.', cut + 1)
    }
  }
  const structural = new Set<string>()
  for (const path of allPathsArray) {
    if (ancestors.has(path)) structural.add(path)
  }
  return structural
}

export function validatePropertyUsCoverage(
  files: readonly UserStoryFileValidation[]
): StoryValidationIssue[] {
  const issues: StoryValidationIssue[] = []

  // 1. Get ALL valid dot-paths from the schema (recursive) — walked once per process.
  const { jsonSchema, paths: allPaths, recordPaths, refTargets } = appSchemaPaths()

  // 2. Identify structural paths (paths that have at least one child)
  const allPathsArray = [...allPaths]
  const structuralPathsSet = buildStructuralPathsSet(allPathsArray)

  // 3. Filter to structural paths, exclude paths under recordPaths
  const filteredPaths = allPathsArray
    .filter((path) => structuralPathsSet.has(path))
    .filter((path) => {
      for (const rp of recordPaths) {
        if (path === rp || path.startsWith(`${rp}.`)) return false
      }
      return true
    })

  // 4. Resolve top-level keys for app config detection
  const defs = jsonSchema['$defs'] as Record<string, unknown> | undefined
  let rootSchema = jsonSchema
  const rootRef = jsonSchema['$ref'] as string | undefined
  if (rootRef && defs) {
    const defKey = rootRef.replace(/^#\/\$defs\//, '')
    rootSchema = (defs[defKey] as Record<string, unknown>) ?? jsonSchema
  }
  const props = rootSchema['properties'] as Record<string, unknown> | undefined
  const topLevelKeys = props ? new Set(Object.keys(props)) : new Set<string>()

  // ── Dimension 1: YAML example coverage ──
  // `documentedPaths` holds dot-paths from APP-ROOTED YAML blocks (rooted at a
  // top-level app key). `documentedFragmentTrees` holds the dot-path trees of
  // COMPONENT-FRAGMENT blocks (rooted at `type: <componentType>`) — these
  // document a component's fields in isolation (e.g. a `type: chart` block with
  // an `emptyState:` sub-block) and would otherwise be missed by the app-rooted
  // filter, leaving a genuinely-documented field flagged as "missing YAML".
  const documentedPaths = new Set<string>()
  const documentedFragmentTrees: string[][] = []
  for (const file of files) {
    const yamlBlocks = extractYamlConfigBlocks(file.rawContent)
    for (const block of yamlBlocks) {
      let parsed: unknown
      try {
        parsed = Bun.YAML.parse(block.yaml)
      } catch {
        continue
      }

      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) continue

      const record = parsed as Record<string, unknown>
      const rootKeys = Object.keys(record)
      const isAppConfig = rootKeys.some((k) => topLevelKeys.has(k))
      if (isAppConfig) {
        for (const path of extractDotPaths(parsed)) {
          documentedPaths.add(path)
        }
      } else if (typeof record['type'] === 'string') {
        documentedFragmentTrees.push(extractDotPaths(parsed))
      }
    }
  }

  // Structural fingerprints of every YAML-documented sub-schema. Keying YAML
  // coverage on the terminal-node fingerprint — not the raw dot-path — lets a
  // field documented ONCE count as covered across all its mirror positions (the
  // recursive `children.*` self-mirror, the `pages.components.*` mirror, and
  // union-branch prefix merges — see dedupeCoverageEntriesByFingerprint).
  const schemaChildren = buildImmediateChildrenMap(allPaths)
  // Two keys per schema path, and BOTH are recorded and BOTH are consulted.
  //
  // The `$ref`-aware key is the one that collapses same-def siblings — the 85
  // keys of `design.components`, the 8 of `auth.emailTemplates`, the 12 type-scale
  // steps. The plain key must stay reachable for two reasons: component-FRAGMENT
  // examples (b) are parsed out of YAML and know nothing about `$defs`, and the
  // `$ref` key alone would split shapes the generator gave duplicate def names.
  // Recording and checking both is a pure widening — it can add coverage, never
  // remove it.
  const fingerprintOf = (path: string): string =>
    computeSchemaPathFingerprint(path, schemaChildren, refTargets)
  const plainFingerprintOf = (path: string): string =>
    computeSchemaPathFingerprint(path, schemaChildren)
  const yamlCoveredFingerprints = new Set<string>()
  // (a) App-rooted examples that exact-match a structural schema path contribute
  //     the schema's own (complete) child shape.
  for (const path of filteredPaths) {
    if (documentedPaths.has(path)) {
      yamlCoveredFingerprints.add(fingerprintOf(path))
      yamlCoveredFingerprints.add(plainFingerprintOf(path))
    }
  }
  // (b) Component-fragment examples contribute their own documented child shape.
  for (const tree of documentedFragmentTrees) {
    const fragmentChildren = buildImmediateChildrenMap(tree)
    for (const path of tree) {
      yamlCoveredFingerprints.add(computeSchemaPathFingerprint(path, fragmentChildren))
    }
  }

  // ── Dimension 2: Acceptance Criteria coverage (per domain) ──
  // A domain has AC coverage if any user story file whose > **Schema** header
  // references the domain's model dir has at least one story with spec IDs.
  //
  // Keyed by `coverageDomainKey`, NOT by the raw directory name: the probe side
  // reads a camelCase dot-path segment, so both sides share that normalizer.
  // Comparing them raw silently missed every multi-word property — it reported
  // `systemSources` as missing both AC and ref coverage while its story carried
  // both. See the note on `coverageDomainKey`.
  const acCoveredDomains = new Set<string>()
  for (const file of files) {
    const headerMatch = FILE_HEADER_SCHEMA_PATTERN.exec(file.rawContent)
    if (!headerMatch?.[1]) continue

    const headerRefs = [...headerMatch[1].matchAll(/`([^`]+)`/g)].map((m) => m[1] ?? '')

    // Check if any story in this file has acceptance criteria (non-empty specIds)
    const hasAc = file.stories.some((story) => story.specIds.length > 0)
    if (!hasAc) continue

    // Map header refs to top-level domains
    for (const ref of headerRefs) {
      const appModelPrefix = 'src/domain/models/app/'
      if (ref.startsWith(appModelPrefix)) {
        const afterPrefix = ref.slice(appModelPrefix.length)
        const domain = afterPrefix.split('/')[0]
        if (domain) acCoveredDomains.add(coverageDomainKey(domain))
      }
    }

    // Also map per-story schema refs to domains
    for (const story of file.stories) {
      if (story.specIds.length === 0) continue
      for (const ref of story.schemaRefs) {
        if (ref.startsWith('src/domain/models/app/')) {
          const afterPrefix = ref.slice('src/domain/models/app/'.length)
          const domain = afterPrefix.split('/')[0]
          if (domain) acCoveredDomains.add(coverageDomainKey(domain))
        }
      }
    }
  }

  // ── Dimension 3: Schema Ref coverage (per domain) ──
  // A domain has ref coverage if any user story references its model directory.
  const allSchemaRefs = collectAllSchemaRefs(files)
  const refCoveredDomains = new Set<string>()
  for (const ref of allSchemaRefs) {
    const appModelPrefix = 'src/domain/models/app/'
    if (ref.startsWith(appModelPrefix)) {
      const afterPrefix = ref.slice(appModelPrefix.length)
      const domain = afterPrefix.split('/')[0]
      if (domain) refCoveredDomains.add(coverageDomainKey(domain))
    }
  }

  // ── Build coverage entries and report issues ──
  const entries: PropertyCoverageEntry[] = []
  for (const path of filteredPaths.sort()) {
    const domain = path.split('.')[0] ?? ''
    const isLeaf = !structuralPathsSet.has(path)
    const isRecord = [...recordPaths].some((rp) => path === rp || path.startsWith(`${rp}.`))

    const hasYamlExample =
      documentedPaths.has(path) ||
      yamlCoveredFingerprints.has(fingerprintOf(path)) ||
      yamlCoveredFingerprints.has(plainFingerprintOf(path))
    // Record-type paths are exempt from AC and Ref checks (can't enumerate their keys)
    // `domain` is a camelCase dot-path segment; both covered-domain sets are
    // keyed by `coverageDomainKey`, so the probe uses it too.
    const domainKey = coverageDomainKey(domain)
    const hasAcCoverage = isRecord || acCoveredDomains.has(domainKey)
    const hasSchemaRef = isRecord || refCoveredDomains.has(domainKey)

    const dims = [hasYamlExample, hasAcCoverage, hasSchemaRef].filter(Boolean).length
    const coverageLevel: PropertyCoverageLevel = dims === 3 ? 'full' : dims > 0 ? 'partial' : 'none'

    entries.push({
      path,
      topLevelDomain: domain,
      isLeaf,
      isRecord,
      hasYamlExample,
      hasAcCoverage,
      hasSchemaRef,
      coverageLevel,
    })
  }

  // Canonicalize mirror positions: count each distinct (domain, coverage class)
  // once so a single field is never reported dozens of times just because the
  // schema enumerates it at many equivalent positions.
  //
  // Classes are built PER CANONICAL DOMAIN, so a shape shared with an unrelated
  // domain cannot chain two in-domain positions together — the domain split in
  // the dedupe key below stays meaningful.
  const pathsByDomain = new Map<string, string[]>()
  for (const entry of entries) {
    const domain = canonicalCoverageDomain(entry.path, entry.topLevelDomain)
    const list = pathsByDomain.get(domain) ?? []
    list.push(entry.path)
    pathsByDomain.set(domain, list)
  }
  const classOfPath = new Map<string, string>()
  for (const [domain, domainPaths] of pathsByDomain) {
    const classes = buildCoverageEquivalenceClasses(domainPaths, (path) => [
      fingerprintOf(path),
      plainFingerprintOf(path),
    ])
    for (const [path, representative] of classes) {
      classOfPath.set(path, `${domain}\0${representative}`)
    }
  }
  const canonicalEntries = dedupeCoverageEntriesByFingerprint(
    entries,
    (path) => classOfPath.get(path) ?? plainFingerprintOf(path)
  )

  // Group by domain for collapse logic
  const noneByDomain = new Map<string, PropertyCoverageEntry[]>()
  const partialByDomain = new Map<string, PropertyCoverageEntry[]>()

  for (const entry of canonicalEntries) {
    if (entry.coverageLevel === 'none') {
      const list = noneByDomain.get(entry.topLevelDomain) ?? []
      list.push(entry)
      noneByDomain.set(entry.topLevelDomain, list)
    } else if (entry.coverageLevel === 'partial') {
      const list = partialByDomain.get(entry.topLevelDomain) ?? []
      list.push(entry)
      partialByDomain.set(entry.topLevelDomain, list)
    }
  }

  // Emit errors for zero-coverage paths (collapse when 5+ per domain)
  for (const [domain, domainEntries] of noneByDomain) {
    if (domainEntries.length >= 5) {
      const examples = domainEntries
        .slice(0, 5)
        .map((e) => `"${e.path}"`)
        .join(', ')
      const more = domainEntries.length > 5 ? ` and ${domainEntries.length - 5} more` : ''
      issues.push({
        file: 'schema-coverage',
        severity: 'error',
        message: `Schema domain "${domain}" has ${domainEntries.length} paths with no user story coverage (no YAML, no AC, no schema ref): ${examples}${more}`,
      })
    } else {
      for (const entry of domainEntries) {
        issues.push({
          file: 'schema-coverage',
          severity: 'error',
          message: `Schema path "${entry.path}" has no user story coverage (no YAML example, no acceptance criteria, no schema reference)`,
        })
      }
    }
  }

  // Emit warnings for partial-coverage paths (collapse when 5+ per domain)
  for (const [domain, domainEntries] of partialByDomain) {
    if (domainEntries.length >= 5) {
      // Summarize which dimensions are most commonly missing
      const missingYaml = domainEntries.filter((e) => !e.hasYamlExample).length
      const missingAc = domainEntries.filter((e) => !e.hasAcCoverage).length
      const missingRef = domainEntries.filter((e) => !e.hasSchemaRef).length
      const missingParts: string[] = []
      if (missingYaml > 0) missingParts.push(`${missingYaml} missing YAML`)
      if (missingAc > 0) missingParts.push(`${missingAc} missing AC`)
      if (missingRef > 0) missingParts.push(`${missingRef} missing schema ref`)
      issues.push({
        file: 'schema-coverage',
        severity: 'warning',
        message: `Schema domain "${domain}" has ${domainEntries.length} paths with partial coverage (${missingParts.join(', ')})`,
      })
    } else {
      for (const entry of domainEntries) {
        const missing: string[] = []
        if (!entry.hasYamlExample) missing.push('YAML example')
        if (!entry.hasAcCoverage) missing.push('acceptance criteria')
        if (!entry.hasSchemaRef) missing.push('schema reference')
        issues.push({
          file: 'schema-coverage',
          severity: 'warning',
          message: `Schema path "${entry.path}" has partial coverage (missing: ${missing.join(', ')})`,
        })
      }
    }
  }

  return issues
}

/**
 * Validate README.md index files against actual user story files on disk.
 * Detects stale file counts and missing quick links.
 */
async function validateReadmeIndexes(): Promise<StoryValidationIssue[]> {
  const issues: StoryValidationIssue[] = []

  // Find all README.md files under user stories
  async function findReadmeFiles(dir: string): Promise<string[]> {
    const readmes: string[] = []
    try {
      const entries = await readdir(dir, { withFileTypes: true })
      for (const entry of entries) {
        const fullPath = join(dir, entry.name)
        if (entry.isDirectory()) {
          readmes.push(...(await findReadmeFiles(fullPath)))
        } else if (entry.name === 'README.md') {
          readmes.push(fullPath)
        }
      }
    } catch {
      // Directory doesn't exist
    }
    return readmes
  }

  const readmeFiles = await findReadmeFiles(USER_STORIES_DIR)

  for (const readmePath of readmeFiles) {
    const content = await readFile(readmePath, 'utf-8')
    const readmeRelative = readmePath.replace(`${process.cwd()}/`, '')
    const readmeDir = readmePath.replace(/\/README\.md$/, '')

    // Check Feature Areas table for stale file counts
    const countPattern =
      /\|\s*\[?\*?\*?([^|\]]*?)\*?\*?\]?\(\.\/([^/)]+)\/?\)\s*\|[^|]*\|\s*(\d+)\s*files?\s*\|/g
    let match
    while ((match = countPattern.exec(content)) !== null) {
      const subDir = match[2] ?? ''
      const claimedCount = parseInt(match[3] ?? '0', 10)
      const subDirPath = join(readmeDir, subDir)

      try {
        const entries = await readdir(subDirPath)
        const mdFiles = entries.filter(
          (f) => f.endsWith('.md') && f !== 'README.md' && f !== 'decisions.md'
        )
        const actualCount = mdFiles.length

        if (actualCount !== claimedCount) {
          issues.push({
            file: readmeRelative,
            severity: 'warning',
            message: `Feature area "${subDir}" claims ${claimedCount} files but has ${actualCount}`,
          })
        }
      } catch {
        // Subdirectory doesn't exist
        issues.push({
          file: readmeRelative,
          severity: 'warning',
          message: `Feature area "${subDir}" directory does not exist`,
        })
      }
    }

    // Check Quick Links section for missing links
    const sections = content.split(/^### /m).slice(1) // Split by ### headers
    for (const section of sections) {
      const sectionLines = section.split('\n')
      const sectionTitle = sectionLines[0]?.trim() ?? ''

      // Find the directory this section maps to by checking link paths
      const linkPattern = /- \[.*?\]\(\.\/([^/]+)\//g
      let linkMatch
      const linkedFiles = new Set<string>()
      let sectionDir = ''

      while ((linkMatch = linkPattern.exec(section)) !== null) {
        sectionDir = linkMatch[1] ?? ''
        // Extract filename from full link path
        const fileMatch = section.slice(linkMatch.index).match(/- \[.*?\]\(\.\/[^/]+\/([^)]+)\)/)
        if (fileMatch?.[1]) {
          linkedFiles.add(fileMatch[1])
        }
      }

      if (!sectionDir || linkedFiles.size === 0) continue

      const sectionDirPath = join(readmeDir, sectionDir)
      try {
        const entries = await readdir(sectionDirPath)
        const mdFiles = entries.filter(
          (f) => f.endsWith('.md') && f !== 'README.md' && f !== 'decisions.md'
        )

        for (const mdFile of mdFiles) {
          if (!linkedFiles.has(mdFile)) {
            issues.push({
              file: readmeRelative,
              severity: 'warning',
              message: `Quick Links "${sectionTitle}" is missing link to ${sectionDir}/${mdFile}`,
            })
          }
        }
      } catch {
        // Directory doesn't exist
      }
    }
  }

  return issues
}

/**
 * Decide whether a "Planned" FEATURES.md feature actually OWNS at least one spec.
 *
 * A spec ID belongs to the US whose derived spec-prefix is the LONGEST match —
 * so ownership requires the US prefix to align on a `-` segment boundary, never
 * a bare `startsWith`. The legacy heuristic shrank the prefix segment-by-segment
 * (down to 2 segments) and used an unbounded `startsWith`, which falsely flagged
 * Planned US that merely SHARE a namespace with sibling specs they do not own:
 *
 *   - `US-ADMIN-DASHBOARD-EDITOR-ISLANDS` (owns nothing) matched the sibling
 *     `EDITOR` US's spec `ADMIN-DASHBOARD-EDITOR-001` after shrinking to
 *     `ADMIN-DASHBOARD-EDITOR`.
 *   - `US-ADMIN-DASHBOARD-COMPONENT-SPLIT-PANE` matched `ADMIN-DASHBOARD-COMPONENTS-001`
 *     because `…-COMPONENT` is a bare `startsWith` prefix of `…-COMPONENTS-…`.
 *   - `US-ADMIN-DASHBOARD-TIER-B-CRUD` shrank all the way to `ADMIN-DASHBOARD`
 *     and matched the unrelated `ADMIN-DASHBOARD-PUBLISH-001`.
 *
 * Strict rule: a spec ID is owned by this US iff it equals the US's `fullPrefix`
 * exactly, or starts with `fullPrefix-` (the next char after the prefix is a
 * segment boundary). A Planned US with zero OWNED specs is not flagged; a Planned
 * US that genuinely has its own specs (e.g. `…-FOO-001` for `US-…-FOO`) still is.
 *
 * @param usId Full US ID from FEATURES.md, e.g. `US-ADMIN-DASHBOARD-EDITOR-ISLANDS`.
 * @param allSpecIds The set of real spec test IDs (e.g. `ADMIN-DASHBOARD-EDITOR-001`).
 */
function plannedFeatureHasOwnedSpecs(usId: string, allSpecIds: ReadonlySet<string>): boolean {
  const fullPrefix = usId.replace(/^US-/, '')
  if (fullPrefix === '') return false
  const ownedBoundary = `${fullPrefix}-`
  for (const specId of allSpecIds) {
    if (specId === fullPrefix || specId.startsWith(ownedBoundary)) return true
  }
  return false
}

/**
 * A FEATURES.md contract row, resolved to the three fields the checks below read.
 */
export interface FeaturesStatusRow {
  readonly feature: string
  readonly status: string
  readonly usId: string
}

/** Phase column: a single digit, whitespace-padded. */
const FEATURES_PHASE_CELL = /^\s*\d\s*$/

/** Status column: one of the three statuses, optionally carrying a `(US-…)` id. */
const FEATURES_STATUS_CELL = /^\s*(Planned|Specified|Covered)\s*\(?(US-[A-Z0-9-]+)?\)?\s*$/

/**
 * Parse one FEATURES.md contract row into `{ feature, status, usId }`, or `null`.
 *
 * Two accepted shapes:
 *   4-col: `| Feature | Description | Phase | Status |`
 *   6-col: `| Feature | Description | Phase | Priority | Status | Progress |`
 * Phase is a single digit; Status is `Planned`/`Specified`/`Covered` optionally
 * followed by a `(US-…)` id; Feature and Description must be non-empty.
 *
 * The window SLIDES left to right and the first hit wins, and several rows
 * rely on that: a row carrying extra leading columns
 * still resolves from the first pipe whose next-but-two cell is a lone digit. The
 * 6-column reading is tried before the 4-column one at each position.
 *
 * WHY THIS IS NOT A REGEX. One interleaving `\s*` with `[^|]+?` lets both
 * classes match a space, so a whitespace-padded cell splits between them in
 * O(width^2) ways, and adjacent cells multiply: on a row that does NOT match, the
 * engine explores all of it. `docs/user-stories/FEATURES.md` holds
 * whitespace-padded spacer rows of more than a thousand characters, on which such
 * a pattern never finishes. Splitting on `|` first makes the cost linear in the
 * line.
 *
 * Cells are split on RAW `|`, deliberately: some rows across the contracts embed
 * a backslash-escaped `\|` in a description, and it ends the cell like any other.
 * `splitMarkdownTableCells` is the escape-aware splitter if that blind spot is
 * ever worth closing — as its own, behaviour-changing commit.
 */
export const parseFeaturesStatusRow = (line: string): FeaturesStatusRow | null => {
  const cells = line.split('|')
  // Cell k sits between pipe k-1 and pipe k, so a delimited cell needs k >= 1, and
  // the status cell additionally needs a CLOSING pipe, hence k <= cells.length - 2.
  const lastClosedCell = cells.length - 2

  for (let featureIdx = 1; featureIdx + 2 <= lastClosedCell; featureIdx++) {
    const feature = cells[featureIdx] ?? ''
    const description = cells[featureIdx + 1] ?? ''
    // `[^|]+?` demanded at least one character in both.
    if (feature.length === 0 || description.length === 0) continue
    if (!FEATURES_PHASE_CELL.test(cells[featureIdx + 2] ?? '')) continue

    // Greedy optional Priority column first, then the 4-column fallback.
    for (const statusIdx of [featureIdx + 4, featureIdx + 3]) {
      if (statusIdx > lastClosedCell) continue
      const statusMatch = FEATURES_STATUS_CELL.exec(cells[statusIdx] ?? '')
      if (!statusMatch) continue
      return {
        feature: feature.trim(),
        status: statusMatch[1] ?? '',
        usId: statusMatch[2]?.trim() ?? '',
      }
    }
  }

  return null
}

/**
 * Validate FEATURES.md bidirectional consistency with user story files.
 *
 * Checks:
 * 1. Planned → Specified promotion: features marked "Planned" that already have spec files
 * 2. FEATURES.md → Stories: US IDs in FEATURES.md with no matching story section (prefix match)
 * 3. Stories → FEATURES.md: story US base IDs with no matching FEATURES.md entry (prefix match)
 * 4. Covered status accuracy: features marked "Covered" whose US IDs have no spec IDs in AC tables
 */
async function validateFeaturesStatus(
  allSpecIds: Set<string>,
  parsedFiles: readonly UserStoryFileValidation[]
): Promise<StoryValidationIssue[]> {
  const issues: StoryValidationIssue[] = []

  // Feature contracts span TWO categories: the root binary contract PLUS each
  // business-app per-app contract. Business-app US IDs (US-BUSINESS-APPS-*) live in
  // business-apps/**/FEATURES.md — NOT the root file — so every contract must be
  // aggregated before the bidirectional checks run, or every business-app story is
  // falsely flagged "not listed in FEATURES.md" (Check 3).
  const featureFiles: string[] = [join(USER_STORIES_DIR, 'FEATURES.md')]
  try {
    const stack = [join(USER_STORIES_DIR, 'business-apps')]
    while (stack.length > 0) {
      const dir = stack.pop()
      if (!dir) continue
      const entries = await readdir(dir, { withFileTypes: true })
      for (const entry of entries) {
        const full = join(dir, entry.name)
        if (entry.isDirectory()) stack.push(full)
        else if (entry.name === 'FEATURES.md') featureFiles.push(full)
      }
    }
  } catch {
    // business-apps/ may not exist — only the root binary contract then
  }

  // Collect all story US IDs from parsed files (base IDs without -NNN suffix)
  const storyUsIds = new Set<string>()
  const storyUsBaseIds = new Set<string>()
  for (const file of parsedFiles) {
    for (const story of file.stories) {
      storyUsIds.add(story.id)
      // Strip trailing -NNN numeric suffix to get base ID
      const baseId = story.id.replace(/-\d{3}$/, '')
      storyUsBaseIds.add(baseId)
    }
  }

  // Collect all US IDs referenced across every FEATURES.md and their story-linked spec IDs
  const featuresUsIds = new Set<string>()
  // Map US ID → { feature name, file, line, status } for reporting
  const featuresEntries: {
    usId: string
    feature: string
    status: string
    line: number
    file: string
  }[] = []

  for (const featuresPath of featureFiles) {
    let content: string
    try {
      content = await readFile(featuresPath, 'utf-8')
    } catch {
      continue // contract file vanished between glob and read
    }

    // Report path relative to docs/user-stories/ (e.g. "FEATURES.md" or
    // "business-apps/cloud/FEATURES.md") so warnings point at the right contract.
    const fileLabel = relative(USER_STORIES_DIR, featuresPath)
    const lines = content.split('\n')

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i] ?? ''

      // Structural parse of the 4-column and 6-column contract row shapes.
      // See parseFeaturesStatusRow for why this is not a regex any more.
      const row = parseFeaturesStatusRow(line)
      if (!row) continue

      const { feature, status, usId } = row

      if (!usId) continue

      featuresUsIds.add(usId)
      featuresEntries.push({ usId, feature, status, line: i + 1, file: fileLabel })

      // Check 1: Planned → Specified promotion.
      // Flag ONLY when a spec ID is owned by THIS US via longest-prefix ownership
      // (exact match or `fullPrefix-` boundary). Avoids false positives where a
      // Planned US merely shares a namespace with sibling specs it does not own —
      // see plannedFeatureHasOwnedSpecs for the rationale.
      if (status === 'Planned' && plannedFeatureHasOwnedSpecs(usId, allSpecIds)) {
        const fullPrefix = usId.replace(/^US-/, '')
        issues.push({
          file: fileLabel,
          severity: 'warning',
          line: i + 1,
          message: `Feature "${feature}" is marked "Planned" but already has spec files (prefix: ${fullPrefix}). Consider updating to "Specified"`,
        })
      }
    }
  }

  // Check 2: FEATURES.md US IDs with no matching story section (prefix match)
  // A FEATURES.md US ID is "matched" if any story US ID starts with it (prefix matching)
  for (const entry of featuresEntries) {
    if (entry.status === 'Planned') continue // Planned features don't need story files yet
    const hasMatchingStory =
      storyUsIds.has(entry.usId) ||
      storyUsBaseIds.has(entry.usId) ||
      [...storyUsIds].some((sid) => sid.startsWith(`${entry.usId}-`))
    if (!hasMatchingStory) {
      issues.push({
        file: entry.file,
        severity: 'warning',
        line: entry.line,
        message: `${entry.file} references "${entry.usId}" (${entry.status}) but no matching user story section exists`,
      })
    }
  }

  // Check 3: Story US base IDs with no matching FEATURES.md entry (prefix match)
  // A story base ID is "matched" if any FEATURES.md US ID is a prefix of it or equals it
  const unmatchedBaseIds = new Set<string>()
  for (const baseId of storyUsBaseIds) {
    const hasFeatureEntry =
      featuresUsIds.has(baseId) || [...featuresUsIds].some((fid) => baseId.startsWith(`${fid}-`))
    if (!hasFeatureEntry) {
      unmatchedBaseIds.add(baseId)
    }
  }

  if (unmatchedBaseIds.size > 0) {
    const sortedIds = [...unmatchedBaseIds].sort()
    if (sortedIds.length >= 5) {
      const examples = sortedIds.slice(0, 5).join(', ')
      const more = sortedIds.length > 5 ? ` and ${sortedIds.length - 5} more` : ''
      issues.push({
        file: 'FEATURES.md',
        severity: 'warning',
        message: `${sortedIds.length} user story IDs are not listed in FEATURES.md: ${examples}${more}`,
      })
    } else {
      for (const baseId of sortedIds) {
        issues.push({
          file: 'FEATURES.md',
          severity: 'warning',
          message: `User story "${baseId}" is not listed in FEATURES.md`,
        })
      }
    }
  }

  // Check 4: "Covered" entries whose US IDs have no spec IDs in any story AC table
  for (const entry of featuresEntries) {
    if (entry.status !== 'Covered') continue

    // Find all stories matching this FEATURES.md US ID (prefix match)
    const matchingStories = parsedFiles.flatMap((f) =>
      f.stories.filter(
        (s) =>
          s.id === entry.usId ||
          s.id.startsWith(`${entry.usId}-`) ||
          s.id.replace(/-\d{3}$/, '') === entry.usId
      )
    )

    if (matchingStories.length === 0) continue // Already caught by Check 2

    const hasAnySpecIds = matchingStories.some((s) => s.specIds.length > 0)
    if (!hasAnySpecIds) {
      issues.push({
        file: entry.file,
        severity: 'warning',
        line: entry.line,
        message: `Feature "${entry.feature}" is marked "Covered" but "${entry.usId}" has no spec IDs in its acceptance criteria`,
      })
    }
  }

  // Check 5: Migration-drift sentinel — when FEATURES.md notes that features
  // are "built-in native" / "no configuration required" / "moved to ...", any
  // spec or user-story still living under the OLD location is an orphan.
  // Example anti-pattern: line 43 says "Mobile Adaptations is now built-in
  // native" but `specs/pages/interactivity/mobile-adaptations/*.spec.ts` exists.
  // These migration notes live in the root (binary) contract only.
  const MIGRATION_SENTINELS = [/built-in native/i, /no configuration required/i]
  let rootLines: string[]
  try {
    rootLines = (await readFile(join(USER_STORIES_DIR, 'FEATURES.md'), 'utf-8')).split('\n')
  } catch {
    rootLines = []
  }
  for (let i = 0; i < rootLines.length; i++) {
    const line = rootLines[i] ?? ''
    if (!MIGRATION_SENTINELS.some((re) => re.test(line))) continue

    // Extract Title-Case feature phrases from the note prose (e.g., "Command
    // Palette", "Favorites & Recent Items", "Mobile Adaptations"). Tolerates
    // "&", "and", and trailing words like "Items".
    const phrases = line.matchAll(/\b([A-Z][a-z]+(?:[ &][A-Z][a-z]+)+)\b/g)
    for (const m of phrases) {
      const phrase = m[1] ?? ''
      // Slugify: "Command Palette" → "command-palette", "Favorites & Recent" → "favorites-recent"
      const slug = phrase
        .toLowerCase()
        .replace(/&/g, '')
        .replace(/\s+/g, '-')
        .replace(/-items?$/, '') // strip "-items" / "-item" suffix
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '')

      // Probe candidate old locations under specs/. Only flag if the dir
      // exists AND contains at least one .spec.ts file.
      const repoRoot = process.cwd()
      const candidates = [
        join(repoRoot, 'specs/pages/interactivity', slug),
        join(repoRoot, 'specs/pages/display', slug),
        join(repoRoot, 'specs/pages/navigation', slug),
      ]
      for (const dir of candidates) {
        try {
          const entries = await readdir(dir)
          const specFiles = entries.filter((f) => f.endsWith('.spec.ts'))
          if (specFiles.length === 0) continue
          // Only warn for RED specs — GREEN/passing specs that test the
          // now-built-in behavior are valid end-user coverage.
          let redSpecCount = 0
          for (const spec of specFiles) {
            const specContent = await readFile(join(dir, spec), 'utf-8')
            if (specContent.includes('.fixme(')) redSpecCount++
          }
          if (redSpecCount > 0) {
            issues.push({
              file: 'FEATURES.md',
              severity: 'warning',
              line: i + 1,
              message: `FEATURES.md note says "${phrase}" is built-in/no-config, but ${redSpecCount} RED spec(s) still exist at ${dir.replace(`${repoRoot}/`, '')}/. Delete the RED specs or remove the note.`,
            })
            break // one warning per phrase is enough
          }
        } catch {
          // dir doesn't exist — clean, no warning
        }
      }
    }
  }

  return issues
}

// =============================================================================
// US Quality Enforcement Checks
// =============================================================================

/**
 * Validate US IDs match their file path.
 * Derives expected US ID from the relative file path, applying abbreviations.
 */
export function validateUSIdConsistency(
  parsedFiles: readonly UserStoryFileValidation[]
): StoryValidationIssue[] {
  const issues: StoryValidationIssue[] = []

  for (const file of parsedFiles) {
    // Skip index.md (cross-cutting stories have varied naming)
    if (file.relativePath.endsWith('index.md')) continue
    if (file.stories.length === 0) continue

    // A template's stories are US-TEMPLATE-<SLUG>-NNN, not a spelling of the
    // `template-apps/<slug>/stories` path — see TEMPLATE_STORY_FILE.
    const template = templateStorySlug(file.relativePath)
    if (template !== undefined) {
      const prefix = `US-TEMPLATE-${template.toUpperCase()}-`
      for (const story of file.stories)
        if (!new RegExp(`^${prefix}\\d{3}$`).test(story.id))
          issues.push({
            file: file.relativePath,
            severity: 'warning',
            message: `US ID "${story.id}" does not match file path. Expected: ${prefix}NNN`,
            line: story.lineNumber,
          })
      continue
    }

    // Strip the persona folder (as-developer/, as-business-owner/, ...)
    const pathWithoutRole = stripPersonaFolder(file.relativePath)

    // Remove .md extension and split into segments
    const pathNoExt = pathWithoutRole.replace(/\.md$/, '')
    const segments = pathNoExt.split('/')

    // Apply abbreviations to first segment
    const firstSeg = segments[0]
    if (firstSeg && PATH_ABBREVIATIONS[firstSeg]) {
      segments[0] = PATH_ABBREVIATIONS[firstSeg] as string
    }

    // Build expected base: uppercase all segments, join with -
    const expectedBase = segments.map((s) => s.toUpperCase()).join('-')
    const isMultiStory = file.stories.length > 1

    for (const story of file.stories) {
      // Allow -CROSS- pattern for cross-cutting stories
      if (story.id.includes('-CROSS-')) continue

      let matches: boolean
      if (isMultiStory) {
        // Multi-story: expect US-{base}-NNN
        matches = story.id.startsWith(`US-${expectedBase}-`)
      } else {
        // Single-story: expect exact US-{base}
        matches = story.id === `US-${expectedBase}`
      }

      if (!matches) {
        const expected = isMultiStory ? `US-${expectedBase}-NNN` : `US-${expectedBase}`
        issues.push({
          file: file.relativePath,
          severity: 'warning',
          message: `US ID "${story.id}" does not match file path. Expected: ${expected}`,
          line: story.lineNumber,
        })
      }
    }
  }

  return issues
}

/**
 * Validate AC granularity: flag stories with too many or too few ACs.
 */
export function validateACGranularity(
  parsedFiles: readonly UserStoryFileValidation[]
): StoryValidationIssue[] {
  const issues: StoryValidationIssue[] = []

  for (const file of parsedFiles) {
    if (file.relativePath.endsWith('index.md')) continue

    // A single-story file is the one shape where the AC_HIGH_CAP advisory cannot
    // be acted on as written. `deriveExpectedSpecPath` branches on the file's
    // STORY COUNT: at <= 1 story a US maps to `specs/{path}.spec.ts`, at 2+ it
    // maps to `specs/{path}/{slug}.spec.ts`. So performing the in-file split the
    // message asks for relocates the expected spec path of the RETAINED story too
    // — orphaning the real spec file on disk and forcing a US-ID change. A
    // cross-FILE split is still available and IS path-stable, but it is a
    // spec-suite refactor rather than the doc edit this message asks for, so it
    // must not gate a green tree.
    //
    // Suppressed rather than downgraded to a softer severity: for a single-story
    // file the advice is wrong, not merely soft.
    //
    // Multi-story files keep the finding, but as a SUGGESTION rather than a
    // warning — see the severity note on the AC_HIGH_CAP branch below.
    const inFileSplitWouldRelocateSpecPaths = file.stories.length === 1

    // Per-story checks
    for (const story of file.stories) {
      const acCount = story.specIds.length
      // AC_EXTREME_CAP is deliberately NOT given the guard above. It fires on
      // no story today (measured: max 32 ACs across 582 US files, i.e. 18 short
      // of the cap), so suppressing it would be unmeasured speculation; and at
      // >50 ACs the smell is severe enough to be worth forcing a human
      // decision, for which the path-stable cross-FILE split and a
      // SPEC_FILE_OVERRIDES entry both remain available.
      if (acCount > AC_EXTREME_CAP) {
        issues.push({
          file: file.relativePath,
          severity: 'warning',
          message: `${story.id} has ${acCount} ACs (>${AC_EXTREME_CAP}), strongly consider splitting into sub-stories`,
          line: story.lineNumber,
        })
      } else if (acCount > AC_HIGH_CAP && !inFileSplitWouldRelocateSpecPaths) {
        // SUGGESTION, not a warning: in a multi-story file the split is
        // path-stable, so the advice is coherent — but it is still advice a
        // reader may rightly decline, and it must not gate `--strict`.
        //
        // In a file of many stories (`pages/data-components/data-table.md`), each
        // `## US-` title slugs onto its OWN spec file via `deriveExpectedSpecPath`, so
        // splitting a story demands a second spec file and fragments the collective
        // regression coverage of the first. The advice can cost more than the smell it
        // names, and that judgement belongs to a human rather than to a finish-line
        // flag.
        issues.push({
          file: file.relativePath,
          severity: 'suggestion',
          message: `${story.id} has ${acCount} ACs (>${AC_HIGH_CAP}), consider splitting`,
          line: story.lineNumber,
        })
      }
    }

    // Per-file check: total ACs across all stories
    const totalACs = file.stories.reduce((sum, s) => sum + s.specIds.length, 0)
    if (totalACs === AC_LOW_FLOOR && file.stories.length > 0) {
      issues.push({
        file: file.relativePath,
        severity: 'warning',
        message: `File has only ${totalACs} AC total across ${file.stories.length} story(ies), consider merging with a related file`,
      })
    }
  }

  return issues
}

/**
 * Validate spec ID prefixes are from the allowed set.
 */
function validateSpecIdPrefixConsistency(
  parsedFiles: readonly UserStoryFileValidation[]
): StoryValidationIssue[] {
  const issues: StoryValidationIssue[] = []
  const reported = new Set<string>()

  for (const file of parsedFiles) {
    for (const story of file.stories) {
      for (const specId of story.specIds) {
        const prefixMatch = /^([A-Z]+-)/.exec(specId)
        if (!prefixMatch) continue

        const prefix = prefixMatch[1] ?? ''
        if (
          !(ALLOWED_SPEC_PREFIXES as readonly string[]).includes(prefix) &&
          !reported.has(prefix)
        ) {
          reported.add(prefix)
          issues.push({
            file: file.relativePath,
            severity: 'warning',
            message: `Spec ID "${specId}" uses unknown prefix "${prefix}". Allowed: ${ALLOWED_SPEC_PREFIXES.join(', ')}`,
            line: story.lineNumber,
          })
        }
      }
    }
  }

  return issues
}

/**
 * Validate no spec ID appears in multiple different user stories (cross-story duplicates).
 * REGRESSION spec IDs are excluded (intentionally cross-referenced).
 */
function validateCrossStoryDuplicateSpecIds(
  parsedFiles: readonly UserStoryFileValidation[]
): StoryValidationIssue[] {
  const issues: StoryValidationIssue[] = []
  const specIdMap = new Map<string, Array<{ file: string; usId: string; line: number }>>()

  for (const file of parsedFiles) {
    for (const story of file.stories) {
      for (const specId of story.specIds) {
        // Skip REGRESSION spec IDs (intentionally shared)
        if (isRegressionSpecId(specId)) continue

        const entries = specIdMap.get(specId) ?? []
        entries.push({ file: file.relativePath, usId: story.id, line: story.lineNumber })
        specIdMap.set(specId, entries)
      }
    }
  }

  for (const [specId, entries] of specIdMap) {
    // Only flag if same spec ID appears in different US stories
    const uniqueStories = new Set(entries.map((e) => e.usId))
    if (uniqueStories.size > 1) {
      const locations = entries.map((e) => `${e.usId} (${e.file})`).join(', ')
      issues.push({
        file: entries[0]?.file ?? 'unknown',
        severity: 'error',
        message: `Spec ID "${specId}" appears in ${uniqueStories.size} different stories: ${locations}`,
        line: entries[0]?.line,
      })
    }
  }

  return issues
}

/**
 * Run user story validation and return all issues.
 */
async function runUserStoryValidation(
  allSpecIds: Set<string>,
  /**
   * specId → full test title, used by the criterion↔title reconciliation to
   * check that a ✅ actually corresponds to the behaviour the criterion claims.
   */
  specTitles: ReadonlyMap<string, string>,
  options: { skipSchema?: boolean; strict?: boolean } = {}
): Promise<{
  files: UserStoryFileValidation[]
  issues: StoryValidationIssue[]
  totalStories: number
  totalACs: number
  schemaStructure: SchemaStructureResult | null
  schemaStructureIssues: StoryValidationIssue[]
  usSpecMappingIssues: readonly USSpecMappingIssue[]
  usSpecMappings: readonly USSpecMapping[]
}> {
  // Find all user story files
  const userStoryFiles = await findUserStoryFiles(USER_STORIES_DIR)
  const storyFiles = userStoryFiles.filter(
    (f) => !f.endsWith('README.md') && !f.endsWith('decisions.md') && !f.endsWith('FEATURES.md')
  )

  if (storyFiles.length === 0) {
    return {
      files: [],
      issues: [],
      totalStories: 0,
      totalACs: 0,
      schemaStructure: null,
      schemaStructureIssues: [],
      usSpecMappingIssues: [],
      usSpecMappings: [],
    }
  }

  // Parse all files
  const parsedFiles: UserStoryFileValidation[] = []
  for (const filePath of storyFiles) {
    const content = await readFile(filePath, 'utf-8')
    const relativePath = filePath.replace(`${USER_STORIES_DIR}/`, '')
    parsedFiles.push(parseUserStoryFileForValidation(relativePath, content))
  }

  // US quality enforcement checks
  const usIdConsistencyIssues = validateUSIdConsistency(parsedFiles)
  const acGranularityIssues = validateACGranularity(parsedFiles)
  const specPrefixIssues = validateSpecIdPrefixConsistency(parsedFiles)
  const crossStoryDuplicateIssues = validateCrossStoryDuplicateSpecIds(parsedFiles)

  // Reconcile each AC's Criterion cell against its linked test's title.
  // Without this, the Status column is the ONLY thing ever checked, so a ✅
  // means "some test with this ID passes" and nothing about what it tests.
  const criterionSyncIssues = validateCriterionTitleSync(parsedFiles, specTitles)

  // Validate file references
  const refIssues = await validateFileReferences(parsedFiles)

  // Validate schema coherence (YAML app config + JSON API responses)
  const schemaCoherenceIssues = validateSchemaCoherence(parsedFiles)

  // Validate schema-to-user-story linking (every schema file must be documented)
  const schemaLinkingIssues = await validateSchemaLinking(parsedFiles)

  // Validate API schema structure mirrors route domains from user stories
  const apiSchemaStructureIssues = await validateApiSchemaStructure(parsedFiles)

  // Validate schema folder structure mirrors AppSchema (unless --skip-schema)
  let schemaStructureIssues: StoryValidationIssue[] = []
  let schemaStructureResult: SchemaStructureResult | null = null
  let schemaPropertyCoverageIssues: StoryValidationIssue[] = []

  if (!options.skipSchema) {
    const structureValidation = await validateSchemaStructure()
    schemaStructureIssues = structureValidation.issues
    schemaStructureResult = structureValidation.result

    // Schema property coverage: always run to surface drift between schema and user stories
    schemaPropertyCoverageIssues = validatePropertyUsCoverage(parsedFiles)
  }

  // Validate README.md indexes (file counts and quick links)
  const readmeIssues = await validateReadmeIndexes()

  // Validate FEATURES.md status consistency
  const featuresIssues = await validateFeaturesStatus(allSpecIds, parsedFiles)

  // Validate US↔Spec file mapping (user story traceability — independent of --skip-schema)
  const usSpecMappings: readonly USSpecMapping[] = buildUSSpecMappings(parsedFiles)
  const allSpecFilePaths = await collectAllSpecFiles(join(process.cwd(), 'specs'))
  const usSpecMappingIssues: readonly USSpecMappingIssue[] = await validateUSSpecMapping(
    usSpecMappings,
    allSpecFilePaths
  )

  // Convert to StoryValidationIssue format for the warnings pipeline
  // These are tracked in allIssues (not schemaStructureIssues) since they're about user story traceability
  const usSpecMappingStoryIssues: StoryValidationIssue[] = usSpecMappingIssues.map((mi) => ({
    file: mi.expectedSpecPath,
    // An unresolved REGRESSION row is report-only while the
    // one-regression-per-file folds are in flight: counted and printed on
    // every `--strict` run, gating nothing.
    severity:
      mi.kind === 'ac-regression-id-unresolved' ? ('suggestion' as const) : ('warning' as const),
    message: `US↔Spec: ${mi.detail}`,
  }))

  // Collect all issues (schema structure issues excluded — tracked separately via schemaStructureIssues)
  const allIssues: StoryValidationIssue[] = [
    ...parsedFiles.flatMap((f) => f.issues),
    ...refIssues,
    ...schemaCoherenceIssues,
    ...schemaLinkingIssues,
    ...apiSchemaStructureIssues,
    ...readmeIssues,
    ...featuresIssues,
    ...usIdConsistencyIssues,
    ...acGranularityIssues,
    ...specPrefixIssues,
    ...crossStoryDuplicateIssues,
    ...usSpecMappingStoryIssues,
    ...criterionSyncIssues,
  ]

  const totalStories = parsedFiles.reduce((sum, f) => sum + f.stories.length, 0)
  const totalACs = parsedFiles.reduce(
    (sum, f) => sum + f.stories.reduce((s, story) => s + story.specIds.length, 0),
    0
  )

  return {
    files: parsedFiles,
    issues: allIssues,
    totalStories,
    totalACs,
    schemaStructure: schemaStructureResult,
    schemaStructureIssues: [...schemaStructureIssues, ...schemaPropertyCoverageIssues],
    usSpecMappingIssues,
    usSpecMappings,
  }
}

// =============================================================================
// Analysis Functions
// =============================================================================

/**
 * Recursively collect every `*.spec.ts` under `dir`, sorted.
 *
 * Exported for `scripts/analyze-criterion-drift.ts`, which must walk the exact
 * same corpus as this validator to reproduce its spec-ID → title map.
 */
export async function findSpecFiles(dir: string): Promise<string[]> {
  const files: string[] = []

  async function walk(currentDir: string) {
    const entries = await readdir(currentDir, { withFileTypes: true })

    for (const entry of entries) {
      const fullPath = join(currentDir, entry.name)

      if (entry.isDirectory()) {
        // Skip __snapshots__ directories
        if (entry.name !== '__snapshots__') {
          await walk(fullPath)
        }
      } else if (entry.name.endsWith('.spec.ts')) {
        files.push(fullPath)
      }
    }
  }

  await walk(dir)
  return files.sort()
}

// =============================================================================
// Regression-step placeholder check
// =============================================================================

/**
 * Issue emitted by `checkRegressionPlaceholders` when an empty regression-step
 * assertion (e.g. `expect(true).toBe(true)`) lacks the mandatory
 * `// REGRESSION-SKIP-REASON: <text>` marker on the immediately preceding line.
 */
interface RegressionPlaceholderIssue {
  readonly file: string // path relative to SPECS_DIR
  readonly line: number // 1-indexed line of the `expect(true).toBe(true)` call
  readonly severity: 'warning' // a placeholder is reported, it does not fail the run
  readonly message: string
}

/**
 * Catch empty regression-test placeholders that lack a justification marker.
 *
 * Rule:
 * - A line matching `expect(true).toBe(true)` (whitespace and trailing `;` permitted)
 *   inside a `@regression`-tagged test (or inside a `test.step(...)` whose enclosing
 *   `test(...)` / `test.describe(...)` title contains `@regression`) is a "skip
 *   placeholder".
 * - Each placeholder MUST be preceded — on the immediately preceding non-blank line
 *   — by a comment starting with `// REGRESSION-SKIP-REASON:` followed by at least
 *   one non-whitespace character.
 * - Otherwise emit a WARNING (not an error).
 *
 * Scope deliberately narrow (false-negatives over false-positives):
 * - Only `@regression`-tagged tests are checked. Bare `expect(true).toBe(true)`
 *   in a non-regression test is a different problem (probably a stubbed unit test).
 * - We do NOT validate the *reason text*; any non-empty string passes. The intent
 *   is to make engineers articulate something — review catches sloppy reasons.
 * - `@regression` membership is detected by scanning upward from the assertion to
 *   the nearest enclosing `test(...)` or `test.describe(...)` and inspecting the
 *   title string for the literal substring `@regression`. Multi-line `test(...)`
 *   calls are handled (we look at the first 200 chars after the opening keyword).
 *   Conservative: if we can't determine ancestry, we skip (false-negative).
 */
async function checkRegressionPlaceholders(
  specFiles: readonly string[]
): Promise<readonly RegressionPlaceholderIssue[]> {
  const issues: RegressionPlaceholderIssue[] = []

  // Matches `expect(true).toBe(true)` with optional whitespace and optional trailing semicolon.
  // Examples that match:
  //   expect(true).toBe(true)
  //   expect(true).toBe(true);
  //   expect( true ).toBe( true )
  const PLACEHOLDER_PATTERN = /\bexpect\s*\(\s*true\s*\)\s*\.\s*toBe\s*\(\s*true\s*\)\s*;?/

  // Matches a valid marker comment: `// REGRESSION-SKIP-REASON: <non-empty reason>`
  // Reason must contain at least one non-whitespace character after the colon.
  const MARKER_PATTERN = /^\s*\/\/\s*REGRESSION-SKIP-REASON:\s*\S/

  // Heuristic: a `test(...)` or `test.describe(...)` (or `.fixme(...)`) header is
  // considered a "@regression block" if its title string contains the literal
  // substring `@regression` within the first ~200 chars after the opening paren.
  //
  // The negative-lookbehind `(?<![.\w])` excludes:
  //   - `regex.test(str)` calls (preceded by `.`) — common false positive
  //   - identifier suffixes like `myTest(...)` or `latest(...)` (preceded by `\w`)
  // Matches: `test(`, `  test(`, `await test(`, `test.fixme(`, `test.describe(`, etc.
  const TEST_HEADER_PATTERN = /(?<![.\w])test(?:\.fixme|\.skip|\.describe|\.only)?\s*\(/

  for (const filePath of specFiles) {
    let content: string
    try {
      content = await readFile(filePath, 'utf-8')
    } catch {
      continue // unreadable — silently skip (consistent with manifest builder)
    }

    if (!PLACEHOLDER_PATTERN.test(content)) continue // fast path: no placeholders at all

    const lines = content.split('\n')
    const relativePath = relative(SPECS_DIR, filePath)

    // For each placeholder hit, decide whether the enclosing test is @regression
    // and whether the immediately preceding non-blank line is a valid marker.
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      if (line === undefined) continue
      if (!PLACEHOLDER_PATTERN.test(line)) continue

      // ── Step 1: walk upward to find enclosing test(...) / test.describe(...)
      //    and check whether its title contains `@regression`.
      // We scan upward until we hit a test header. We collect text from the
      // header line forward until we see the first `,` or `)` outside a string
      // — that range contains the title argument. This handles multi-line
      // test(...) calls where options are on later lines.
      let isInRegression = false
      let foundHeader = false

      for (let j = i - 1; j >= 0; j--) {
        const candidate = lines[j]
        if (candidate === undefined) continue
        if (!TEST_HEADER_PATTERN.test(candidate)) continue

        // Found a candidate test header. Concatenate up to 6 lines starting here
        // to capture multi-line test(...) titles + options.
        const slice = lines.slice(j, Math.min(j + 6, lines.length)).join('\n')
        // Quick substring check — false positives here are acceptable
        // (a test that mentions "@regression" in an options block is still a
        // regression test by our definition).
        if (slice.includes('@regression')) {
          isInRegression = true
        }
        foundHeader = true
        break
      }

      // If we couldn't find an enclosing test header, skip (be conservative).
      if (!foundHeader || !isInRegression) continue

      // ── Step 2: check the immediately preceding non-blank line for the marker.
      let prevNonBlankIdx = -1
      for (let k = i - 1; k >= 0; k--) {
        const candidate = lines[k]
        if (candidate === undefined) continue
        if (candidate.trim() === '') continue
        prevNonBlankIdx = k
        break
      }

      const prevLine = prevNonBlankIdx >= 0 ? lines[prevNonBlankIdx] : undefined
      const hasValidMarker = prevLine !== undefined && MARKER_PATTERN.test(prevLine)

      if (!hasValidMarker) {
        issues.push({
          file: relativePath,
          line: i + 1, // 1-indexed for human / editor consumption
          severity: 'warning',
          message:
            'empty @regression step missing REGRESSION-SKIP-REASON marker — add `// REGRESSION-SKIP-REASON: <reason>` on the line immediately above',
        })
      }
    }
  }

  return issues
}

// =============================================================================
// Anti-enumeration content check
// =============================================================================

/**
 * Issue emitted by `checkAntiEnumeration` when an authenticated E2E test asserts
 * a 403 status code. Per CLAUDE.md standing rule S1, authenticated-but-unauthorized
 * responses must return 404 (not 403) to prevent resource enumeration.
 */
interface AntiEnumerationIssue {
  readonly file: string // path relative to SPECS_DIR
  readonly line: number // 1-indexed line of the offending assertion
  readonly severity: 'error' // S1 anti-enumeration is a hard quality gate per docs/architecture/patterns/pre-launch-security-checklist.md
  readonly message: string
}

/**
 * Catch S1 anti-enumeration violations in authenticated E2E tests.
 *
 * Rule (see `CLAUDE.md` → Pre-Launch Security → S1):
 * - Any assertion that an HTTP status equals 403 (via `toBe(403)` or membership
 *   in an array literal like `[200, 403]`) inside an authenticated test is a
 *   likely S1 violation. Authenticated-but-unauthorized responses MUST return
 *   404, not 403, since 403 leaks the existence of the underlying resource.
 * - A test is "authenticated" when its enclosing `test(...)` / `test.fixme(...)`
 *   block (NOT the immediate `test.step(...)`, but the outer test function)
 *   creates an authenticated session via one of the well-known fixture helpers
 *   (`createAuthenticatedUser`, `createAuthenticatedAdmin`,
 *   `createAuthenticatedMember`, `createAuthenticatedViewer`,
 *   `createAuthenticatedOwner`, etc.) OR explicitly attaches a bearer/cookie
 *   header in the same test body.
 * - Annotation escape hatch: if the offending line OR the immediately preceding
 *   non-blank line contains the literal comment `// 403 OK:` (with any
 *   trailing reason text), the hit is treated as ack'd and skipped. Use this
 *   for legitimate unauthenticated cases that happen to live in an otherwise
 *   authenticated test block, or for non-status `403` literals.
 *
 * Scope deliberately narrow (false-negatives over false-positives):
 * - We only flag literal `403`s. Variables (`expect(res.status()).toBe(forbidden)`)
 *   are not flagged.
 * - We do NOT flag 403 assertions in tests with no detected authenticated
 *   fixture. Pre-auth or post-sign-out 401/403 cases are legitimate.
 * - We match both `toBe(403)` and array-literal forms like `[200, 403]` /
 *   `[403, 404]` / `[401, 403]` etc.
 */
async function checkAntiEnumeration(
  specFiles: readonly string[]
): Promise<readonly AntiEnumerationIssue[]> {
  const issues: AntiEnumerationIssue[] = []

  // Matches `.toBe(403)` with optional whitespace around 403 and optional trailing semicolon.
  // Also matches `403` literal inside an array literal — common form is
  //   `expect([200, 403]).toContain(status)` or `expect([401, 403]).toContain(...)`.
  // We exclude `.not.toBe(403)` (assertion that status is NOT 403, which is fine).
  const TO_BE_403 = /(?<!not)\.\s*toBe\s*\(\s*403\s*\)/
  const ARRAY_403 = /\[\s*(?:\d+\s*,\s*)*403(?:\s*,\s*\d+)*\s*\]/

  // Annotation escape hatch: `// 403 OK:` (with any reason after the colon, or even none).
  // We're lenient: any line starting with `//` and containing `403 OK:` qualifies.
  // This intentionally also accepts a same-line trailing comment.
  const ANNOTATION = /\/\/\s*403\s+OK\s*:/i

  // Heuristic: enclosing test header — `test(...)`, `test.fixme(...)`,
  // `test.skip(...)`, `test.only(...)`. We deliberately EXCLUDE `test.describe(...)`
  // (a grouping wrapper that holds multiple tests, not itself an auth scope) and
  // `test.step(...)` (a sub-scope within one test). Negative lookbehind excludes
  // `regex.test(...)`, `latest(...)`, etc.
  const TEST_HEADER_PATTERN = /(?<![.\w])test(?:\.fixme|\.skip|\.only)?\s*\(/

  // `test.step(...)` is NOT a fresh test scope — we step past it to find the
  // outer `test(...)`. Match these so we can skip over them while walking up.
  const TEST_STEP_PATTERN = /(?<![.\w])test\s*\.\s*step\s*\(/

  // `test.describe(...)` is a grouping wrapper. We must walk THROUGH it without
  // treating it as an auth scope. Match so we can skip while walking up.
  const TEST_DESCRIBE_PATTERN = /(?<![.\w])test\s*\.\s*describe\s*\(/

  // Patterns indicating the surrounding test body authenticates the user.
  // Order is unimportant; any match qualifies. We include `signUp` and `signIn`
  // because Better Auth establishes a session cookie automatically on a successful
  // sign-up — a test that signs up a user then asserts 403 on a privileged endpoint
  // IS the S1 case we want to flag (authenticated-but-unauthorized).
  const AUTH_FIXTURE_PATTERNS: readonly RegExp[] = [
    /\bcreateAuthenticatedUser\s*\(/,
    /\bcreateAuthenticatedOwner\s*\(/,
    /\bcreateAuthenticatedMember\s*\(/,
    /\bcreateAuthenticatedViewer\s*\(/,
    /\bcreateAuthenticatedAdmin\s*\(/,
    // Catch-all for future `createAuthenticatedXxx(...)` helpers added to fixtures.
    /\bcreateAuthenticated[A-Z][A-Za-z0-9]*\s*\(/,
    // Better Auth fixture helpers — both establish/imply a session
    /\bsignUp\s*\(/,
    /\bsignIn\s*\(/,
    // Generic login helper
    /\bloginAs\s*\(/,
    // Explicit auth header injection — picks up bearer/cookie patterns where the
    // value is a template substitution (`Authorization: \`Bearer ${...}\`` or
    // `Authorization: ${token}` style).
    /Authorization\s*:\s*[`'"][^`'"]*\$\{/,
  ]

  for (const filePath of specFiles) {
    let content: string
    try {
      content = await readFile(filePath, 'utf-8')
    } catch {
      continue // unreadable — silently skip (consistent with manifest builder)
    }

    if (!TO_BE_403.test(content) && !ARRAY_403.test(content)) continue // fast path

    const lines = content.split('\n')
    const relativePath = relative(SPECS_DIR, filePath)

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      if (line === undefined) continue

      // Skip lines that are themselves the annotation comment.
      // (Otherwise `// 403 OK: foo` would match ARRAY_403 via the literal "403" — well,
      // the regex requires brackets so it wouldn't, but TO_BE_403 also can't match. Safe.)
      const hasHit = TO_BE_403.test(line) || ARRAY_403.test(line)
      if (!hasHit) continue

      // ── Step 1: annotation escape hatch ──
      // Check this line AND the immediately preceding non-blank line.
      if (ANNOTATION.test(line)) continue

      let prevNonBlankIdx = -1
      for (let k = i - 1; k >= 0; k--) {
        const candidate = lines[k]
        if (candidate === undefined) continue
        if (candidate.trim() === '') continue
        prevNonBlankIdx = k
        break
      }
      const prevLine = prevNonBlankIdx >= 0 ? lines[prevNonBlankIdx] : undefined
      if (prevLine !== undefined && ANNOTATION.test(prevLine)) continue

      // ── Step 2: walk upward to the NEAREST enclosing `test(...)` header,
      //    skipping `test.step(...)` and `test.describe(...)` lines entirely.
      //
      // Why nearest-match is correct: Playwright forbids declaring a `test(...)`
      // inside a `test.step(...)` callback, so the first `test(` header above an
      // assertion — ignoring `.step` and `.describe` — is always that
      // assertion's own test. Sibling steps within the same test are not
      // nesting and must not shift the resolution.
      //
      // Do not count the steps passed on the way up: sibling steps are not nesting,
      // so a depth counter would make the walk sail past its own header to an
      // unrelated earlier test, or off the top of the file.
      //
      // The traversal remains conservative: if we run off the top of the file
      // without finding a test, we skip (false-negative).
      let outerTestStart = -1
      for (let j = i - 1; j >= 0; j--) {
        const candidate = lines[j]
        if (candidate === undefined) continue

        // `test.describe(...)` is a grouping wrapper and `test.step(...)` is a
        // sub-scope within one test — neither opens an auth scope, so walk
        // through both. Check them BEFORE TEST_HEADER_PATTERN: although that
        // pattern excludes `.describe`/`.step` from its variant union, a line
        // such as `test.describe(` still contains a bare `test` token that the
        // lookbehind alone would not reject in every formatting.
        if (TEST_DESCRIBE_PATTERN.test(candidate)) continue
        if (TEST_STEP_PATTERN.test(candidate)) continue
        if (TEST_HEADER_PATTERN.test(candidate)) {
          outerTestStart = j
          break
        }
      }
      if (outerTestStart < 0) continue // no enclosing test — false-negative is fine

      // ── Step 3: collect the outer test body (from `test(` opening paren to
      //    matching closing paren) and check for any authenticated-fixture marker.
      //
      // We track PARENTHESES (not braces) — the entire `test(...)` call is
      // bracketed by `(` and `)`, and that's the slice we want. Tracking braces
      // doesn't work because the options arg `{ tag: [...] }` closes the brace
      // count to zero before the test body even starts.
      //
      // We skip parens that appear inside strings, comments, and regex literals.
      // We use a deliberately simple state machine here: full lexing is overkill
      // for a content check. Cap at 400 lines.
      const MAX_BODY_LINES = 400
      let parenDepth = 0
      let bodyEnd = Math.min(outerTestStart + MAX_BODY_LINES, lines.length - 1)
      let seenFirstParen = false
      let inString: string | null = null // ', ", or `
      let inSingleLineComment: boolean
      let inMultiLineComment = false
      bodyScan: for (let k = outerTestStart; k <= bodyEnd; k++) {
        const candidate = lines[k]
        if (candidate === undefined) break
        inSingleLineComment = false // resets at start of each line
        for (let c = 0; c < candidate.length; c++) {
          const ch = candidate[c]
          const next = candidate[c + 1]
          const prev = c > 0 ? candidate[c - 1] : ''

          if (inSingleLineComment) continue
          if (inMultiLineComment) {
            if (ch === '*' && next === '/') {
              inMultiLineComment = false
              c++ // skip the '/'
            }
            continue
          }
          if (inString !== null) {
            if (ch === '\\' && next !== undefined) {
              c++ // skip escaped char
              continue
            }
            if (ch === inString) inString = null
            continue
          }
          // Not in string/comment now.
          if (ch === '/' && next === '/') {
            inSingleLineComment = true
            continue
          }
          if (ch === '/' && next === '*') {
            inMultiLineComment = true
            c++ // skip the '*'
            continue
          }
          if (ch === '"' || ch === "'" || ch === '`') {
            inString = ch
            continue
          }
          if (ch === '(') {
            parenDepth++
            seenFirstParen = true
          } else if (ch === ')') {
            parenDepth--
            if (seenFirstParen && parenDepth === 0) {
              bodyEnd = k
              break bodyScan
            }
          }
          // Suppress unused-prev warning; keep for future use if needed
          void prev
        }
      }

      const body = lines.slice(outerTestStart, bodyEnd + 1).join('\n')
      const isAuthenticated = AUTH_FIXTURE_PATTERNS.some((p) => p.test(body))
      if (!isAuthenticated) continue

      issues.push({
        file: relativePath,
        line: i + 1, // 1-indexed for editors / agents
        severity: 'error',
        message:
          'authenticated test asserts 403 — S1 anti-enumeration requires 404 (or annotate the line above with `// 403 OK: <reason>` if intentional)',
      })
    }
  }

  return issues
}

function extractTests(content: string, _filePath: string): SpecTest[] {
  const tests: SpecTest[] = []

  // Find all test declarations
  let match: RegExpExecArray | null

  // Reset regex state
  TEST_PATTERN.lastIndex = 0
  TEST_FIXME_PATTERN.lastIndex = 0

  // Find regular tests
  while ((match = TEST_PATTERN.exec(content)) !== null) {
    // Group 1 is the opening delimiter; group 2 is the title.
    const testName = match[2]
    if (!testName) continue
    const matchIndex = match.index

    // Find line number
    const beforeMatch = content.substring(0, matchIndex)
    const lineNumber = beforeMatch.split('\n').length

    // Extract the full test block — `test('name', { options }, async () => { ... })`
    // up to the `)` that closes `test(`. An unbalanced scan yields an empty body,
    // which surfaces loudly as MISSING_TAG rather than silently.
    const testStart = matchIndex
    const testEnd = Math.max(findCallEnd(content, testStart), testStart)
    const rawContent = content.substring(testStart, testEnd)

    // Check for GIVEN/WHEN/THEN
    const hasGiven = GIVEN_PATTERN.test(rawContent)
    const hasWhen = WHEN_PATTERN.test(rawContent)
    // THEN can be explicit comment or implicit via expect().rejects/.resolves pattern
    const hasThen = THEN_PATTERN.test(rawContent) || IMPLICIT_THEN_PATTERN.test(rawContent)

    // Extract spec ID from test name
    const idMatch = testName.match(SPEC_ID_PATTERN)
    const id = idMatch?.[1] ?? null

    // Check for tag (supports both { tag: '@spec' } and { tag: ['@spec', '@domain:tables'] })
    const tagMatch = rawContent.match(TAG_PATTERN)
    const tag = tagMatch ? ((tagMatch[1] ?? tagMatch[2]) as '@spec' | '@regression') || null : null
    const domainMatch = rawContent.match(DOMAIN_TAG_PATTERN)
    const domain = domainMatch?.[1] ?? null

    // Check if it's a fixme test
    const isFixme = false

    tests.push({
      id,
      name: testName as string,
      tag,
      domain,
      hasGiven,
      hasWhen,
      hasThen,
      lineNumber,
      isFixme,
      rawContent,
    })
  }

  // Find fixme tests
  while ((match = TEST_FIXME_PATTERN.exec(content)) !== null) {
    // Group 1 is the opening delimiter; group 2 is the title.
    const testName = match[2]
    if (!testName) continue
    const matchIndex = match.index

    const beforeMatch = content.substring(0, matchIndex)
    const lineNumber = beforeMatch.split('\n').length

    // Extract the full test block by matching the parenthesis of `test.fixme(`.
    const testStart = matchIndex
    const testEnd = Math.max(findCallEnd(content, testStart), testStart)
    const rawContent = content.substring(testStart, testEnd)

    const hasGiven = GIVEN_PATTERN.test(rawContent)
    const hasWhen = WHEN_PATTERN.test(rawContent)
    // THEN can be explicit comment or implicit via expect().rejects/.resolves pattern
    const hasThen = THEN_PATTERN.test(rawContent) || IMPLICIT_THEN_PATTERN.test(rawContent)

    const idMatch = testName.match(SPEC_ID_PATTERN)
    const id = idMatch?.[1] ?? null

    const tagMatch = rawContent.match(TAG_PATTERN)
    const tag = tagMatch ? ((tagMatch[1] ?? tagMatch[2]) as '@spec' | '@regression') || null : null
    const domainMatch = rawContent.match(DOMAIN_TAG_PATTERN)
    const domain = domainMatch?.[1] ?? null

    tests.push({
      id,
      name: testName as string,
      tag,
      domain,
      hasGiven,
      hasWhen,
      hasThen,
      lineNumber,
      isFixme: true,
      rawContent,
    })
  }

  return tests.sort((a, b) => a.lineNumber - b.lineNumber)
}

/** The first ordinal gap found inside ONE spec-ID prefix family. */
export interface NonSequentialSpecIds {
  /** Everything before the trailing three-digit ordinal, e.g. `API-ANALYTICS-COLLECT`. */
  readonly family: string
  readonly previousId: string
  readonly currentId: string
}

/**
 * Find the first ordinal gap inside a single spec-ID PREFIX FAMILY.
 *
 * A spec ID is `<FAMILY>-<NNN>`, and one spec file routinely holds several
 * families: `specs/app/analytics/collect.spec.ts` carries both
 * `API-ANALYTICS-COLLECT-NNN` and `APP-ANALYTICS-COLLECT-PAGE-VIEWS-SQLITE-NNN`.
 * Sequence is a property of a family, never of a file.
 *
 * Read by the trailing three digits alone, the boundary between two interleaved
 * families would be a gap: `API-ANALYTICS-COLLECT-014` followed by
 * `APP-ANALYTICS-COLLECT-PAGE-VIEWS-SQLITE-001` is not one, since each family
 * is dense.
 *
 * What it reports:
 *
 * - **One finding per file.** It stops at the first gap. A file with three
 *   fragmented families is one line of output, not three; the message names the
 *   family so the reader still knows where to look.
 * - **Gaps from IDs shared across files still fire.** When a family is split
 *   across sibling spec files, the half living here legitimately skips ordinals,
 *   and the message says so in its own text — "expected when IDs are shared
 *   across files". The finding is a suggestion, advice rather than a gate.
 *   Suppressing it here would need a cross-file ID index this per-file check
 *   does not have.
 * - **Order is file order, not sorted order.** Within a family, ordinals are
 *   compared in the order the tests appear, so `003` before `001` is reported
 *   rather than silently sorted into sequence.
 *
 * An ID with no trailing three-digit ordinal is skipped rather than counted as
 * ordinal 0 — it cannot belong to a sequence, and a zero would collide with a
 * real `-000`.
 */
export function findNonSequentialSpecIds(
  specTestIds: readonly string[]
): NonSequentialSpecIds | null {
  const families = new Map<string, { readonly id: string; readonly ordinal: number }[]>()

  for (const id of specTestIds) {
    const match = /^(.*)-(\d{3})$/.exec(id)
    const family = match?.[1]
    const ordinal = match?.[2]
    if (family === undefined || ordinal === undefined) continue

    const entry = { id, ordinal: parseInt(ordinal, 10) }
    const bucket = families.get(family)
    if (bucket) bucket.push(entry)
    else families.set(family, [entry])
  }

  // Map iteration is insertion order, so families are visited in order of first
  // appearance in the file — so the output is deterministic.
  for (const [family, entries] of families) {
    for (let i = 1; i < entries.length; i++) {
      const current = entries[i]
      const previous = entries[i - 1]
      if (current && previous && current.ordinal !== previous.ordinal + 1) {
        return { family, previousId: previous.id, currentId: current.id }
      }
    }
  }

  return null
}

/**
 * Whether a test body (comments already stripped) makes at least one
 * assertion — the predicate behind `ZERO_ASSERTIONS`.
 *
 * Counts every entry point Playwright's `expect` offers that ASSERTS
 * (`node_modules/playwright/types/test.d.ts`, the `Expect` type):
 *
 *   - `expect(actual)` — the plain call;
 *   - `expect.soft(actual)` — records a failure without stopping the test;
 *   - `expect.poll(() => value)` — retries a callback until the matcher passes;
 *   - `expect.configure({ … })(actual)` — returns a configured `expect`, and the
 *     call it is immediately applied to is the assertion.
 *
 * and, as before, the fixture helpers named `expect<Something>(` (e.g.
 * `expect401Unauthorized(` in `specs/fixtures/auth.ts`), which call `expect`
 * internally and so count as transitive assertions.
 *
 * Whitespace — including a line break — is allowed between `expect` and the
 * `.`, because Prettier breaks a long `await expect.poll(...)` chain as
 * `await expect\n  .poll(...)`. The two specs that surfaced this gap were
 * written exactly that way and asserted through nothing else.
 *
 * Deliberately NOT counted: `expect.extend(` (defines matchers, asserts
 * nothing), `expect.getState(`, and the asymmetric matchers (`expect.any(`,
 * `expect.objectContaining(` …), which only ever appear as ARGUMENTS of a
 * real assertion and would otherwise let a body that merely builds a matcher
 * pass as asserted.
 */
export const hasAssertionCall = (body: string): boolean =>
  /\bexpect(?:[A-Za-z0-9]*\s*\(|\s*\.\s*(?:soft|poll|configure)\s*\()/.test(body)

function analyzeQuality(file: SpecFile): QualityIssue[] {
  const issues: QualityIssue[] = []

  for (const test of file.tests) {
    // Skip regression tests - they are mirrors of @spec tests and don't need individual validation
    // Regression tests are identified by @regression tag OR -REGRESSION suffix in spec ID
    const isRegressionTest =
      test.tag === '@regression' || (test.id !== null && isRegressionSpecId(test.id))
    if (isRegressionTest) {
      continue
    }

    // Check for spec ID - required for @spec tests
    if (!test.id && test.tag === '@spec') {
      issues.push({
        type: 'error',
        code: 'MISSING_SPEC_ID',
        message: `Test missing spec ID (expected format: APP-FEATURE-001)`,
        line: test.lineNumber,
        testId: test.name,
      })
    }

    // Check fixme tests for implementation readiness (TDD pipeline)
    if (test.isFixme && test.tag === '@spec') {
      // Strip comments and whitespace from test body to check if there's real code
      const bodyWithoutComments = test.rawContent
        .replace(/\/\/.*$/gm, '') // Remove single-line comments
        .replace(/\/\*[\s\S]*?\*\//g, '') // Remove multi-line comments
        .replace(/(['"`])(?:\\[\s\S]|(?!\1)[^\\])*?\1/g, '') // Strings, closed by their OWN quote
      // Check for real test code: expect(), await, page., function calls, assignments
      const hasRealCode =
        /\bexpect\s*\(/.test(bodyWithoutComments) ||
        /\bawait\s+\w/.test(bodyWithoutComments) ||
        /\bpage\./.test(bodyWithoutComments) ||
        /\bcaptureCliCommand\b/.test(bodyWithoutComments) ||
        /\bcaptureCliOutput\b/.test(bodyWithoutComments) ||
        /\bstartServerWithSchema\b/.test(bodyWithoutComments) ||
        /\bstartCliWithConfigFile\b/.test(bodyWithoutComments) ||
        /\bstartCliServer\b/.test(bodyWithoutComments) ||
        /\bcreateTemp/.test(bodyWithoutComments) ||
        /\bfetch\s*\(/.test(bodyWithoutComments) ||
        /\bconst\s+\w+\s*=/.test(bodyWithoutComments) ||
        /\blet\s+\w+\s*=/.test(bodyWithoutComments)
      if (!hasRealCode) {
        issues.push({
          type: 'warning',
          code: 'EMPTY_FIXME',
          message: `Fixme test has no implementation code — not ready for TDD pipeline`,
          line: test.lineNumber,
          testId: test.id || test.name,
        })
      }
    }

    // Check for zero-assertion @spec tests (non-fixme only — these are false tests giving false CI confidence)
    if (test.tag === '@spec' && !test.isFixme) {
      const bodyWithoutCommentsForAssert = test.rawContent
        .replace(/\/\/.*$/gm, '')
        .replace(/\/\*[\s\S]*?\*\//g, '')
      if (!hasAssertionCall(bodyWithoutCommentsForAssert)) {
        issues.push({
          type: 'error',
          code: 'ZERO_ASSERTIONS',
          message: `Non-fixme @spec test has zero expect() calls — false test giving false CI confidence`,
          line: test.lineNumber,
          testId: test.id || test.name,
        })
      }
    }

    // Check for GIVEN/WHEN/THEN structure (all @spec tests, including fixme — GWT is the spec contract)
    if (test.tag === '@spec') {
      if (!test.hasGiven) {
        issues.push({
          type: 'warning',
          code: 'MISSING_GIVEN',
          message: `Test missing GIVEN comment (setup context)`,
          line: test.lineNumber,
          testId: test.id || test.name,
        })
      }
      if (!test.hasWhen) {
        issues.push({
          type: 'warning',
          code: 'MISSING_WHEN',
          message: `Test missing WHEN comment (action)`,
          line: test.lineNumber,
          testId: test.id || test.name,
        })
      }
      if (!test.hasThen) {
        issues.push({
          type: 'warning',
          code: 'MISSING_THEN',
          message: `Test missing THEN comment (assertion)`,
          line: test.lineNumber,
          testId: test.id || test.name,
        })
      }
    }

    // Check for tag - tests must have @spec or @regression tag
    if (!test.tag && !test.isFixme) {
      issues.push({
        type: 'error',
        code: 'MISSING_TAG',
        message: `Test missing tag (@spec or @regression)`,
        line: test.lineNumber,
        testId: test.id || test.name,
      })
    }

    // Check for domain tag - tests with @spec or @regression must also have @domain:*
    // (applies to fixme tests too — the domain tag is what scopes TDD pipeline runs)
    if (test.tag && !test.domain) {
      issues.push({
        type: 'warning',
        code: 'MISSING_DOMAIN_TAG',
        message: `Test has ${test.tag} but missing @domain:* tag — run: bun run scripts/add-spec-tags.ts`,
        line: test.lineNumber,
        testId: test.id || test.name,
      })
    }

    // Check test name quality
    if (test.name.length < 20) {
      issues.push({
        type: 'suggestion',
        code: 'SHORT_TEST_NAME',
        message: `Test name is too short - consider being more descriptive`,
        line: test.lineNumber,
        testId: test.id || test.name,
      })
    }

    // Check for vague test names
    const vaguePatterns = [/^should work$/i, /^test\s+\d+$/i, /^it works$/i, /^basic test$/i]
    if (vaguePatterns.some((p) => p.test(test.name))) {
      issues.push({
        type: 'error',
        code: 'VAGUE_TEST_NAME',
        message: `Test name is too vague - describe the specific behavior`,
        line: test.lineNumber,
        testId: test.id || test.name,
      })
    }

    // Check for TODO comments in test
    TODO_PATTERN.lastIndex = 0
    let todoMatch: RegExpExecArray | null
    while ((todoMatch = TODO_PATTERN.exec(test.rawContent)) !== null) {
      const todoText = todoMatch[1]?.trim() || 'No description'
      issues.push({
        type: 'warning',
        code: 'TODO_IN_TEST',
        message: `TODO: ${todoText}`,
        line: test.lineNumber,
        testId: test.id || test.name,
      })
    }
  }

  // Check file-level issues
  const specTests = file.tests.filter((t) => t.tag === '@spec')
  const regressionTests = file.tests.filter((t) => t.tag === '@regression')

  // Deliberately counts ALL @spec tests, fixme included — unlike its sibling
  // REGRESSION_MISSING_STEPS below. This asks a structural question ("does this
  // spec file have a regression companion at all?"), not "assert this specific
  // unimplemented behaviour". An all-fixme file can answer it honestly: a
  // @regression test may carry empty placeholder steps, which the separate
  // `Regression Placeholders` check exists to keep justified. So nothing
  // unsatisfiable is being demanded here, and the exemption does not apply.
  if (specTests.length > 0 && regressionTests.length === 0) {
    issues.push({
      type: 'warning',
      code: 'MISSING_REGRESSION',
      message: `File has ${specTests.length} @spec test(s) but no @regression test — add a regression test combining all specs as test.step() sections`,
    })
  }

  // Check that every IMPLEMENTED @spec ID is covered by a test.step() across the
  // file's @regression test(s). Coverage is COLLECTIVE: a file may legitimately
  // carry multiple split parallel @regression tests (`<PREFIX>-REGRESSION-1`/`-2`/`-3`)
  // where each sibling covers a subset of @spec IDs — together they cover all.
  //
  // `test.fixme()` specs are EXEMPT, because they describe behaviour that does not
  // exist yet: a regression step naming such an ID could only assert something the
  // engine has never implemented, so the demand is unsatisfiable honestly. This is
  // the same position the ZERO_ASSERTIONS check already takes when it exempts fixme
  // specs from needing assertions of their own — a fixme spec has nothing to assert,
  // in its own body or in a regression step. It is NOT a suppression mechanism:
  // there is no allowlist and no marker, so the moment `.fixme` is removed the ID
  // re-enters this set and an uncovered spec warns again.
  const implementedSpecTests = specTests.filter((t) => !t.isFixme)
  if (regressionTests.length > 0 && implementedSpecTests.length > 0) {
    const specIds = implementedSpecTests.map((t) => t.id).filter(Boolean) as string[]
    // Match against `test.step(...)` TITLES, not raw source text. The previous
    // `combinedRegressionContent.includes(id)` was satisfied by the spec ID
    // appearing anywhere in the file — including inside a `//` comment — so a
    // criterion could be marked "covered by a regression step" by mentioning it
    // in prose. See `extractRegressionStepTitles`.
    const stepTitles = regressionTests.flatMap((r) => extractRegressionStepTitles(r.rawContent))
    const missingSteps = specIds.filter((id) => !stepTitlesCoverSpecId(stepTitles, id))
    if (missingSteps.length > 0) {
      const firstRegression = regressionTests[0]
      const regressionLabel =
        regressionTests.length > 1
          ? `${regressionTests.length} @regression tests are`
          : '@regression test is'
      issues.push({
        type: 'warning',
        code: 'REGRESSION_MISSING_STEPS',
        message: `${regressionLabel} missing test.step() for ${missingSteps.length}/${specIds.length} implemented @spec IDs: ${missingSteps.slice(0, 5).join(', ')}${missingSteps.length > 5 ? ` … and ${missingSteps.length - 5} more` : ''}`,
        line: firstRegression?.lineNumber,
        testId: firstRegression?.id || firstRegression?.name,
      })
    }
  }

  // Check for sequential spec IDs (exclude regression tests - they have a
  // -REGRESSION[-N] suffix, not a numeric ordinal in the validated range)
  const specTestIds = file.tests
    .filter((t) => t.tag === '@spec' && t.id && !isRegressionSpecId(t.id))
    .map((t) => t.id)
    .filter(Boolean) as string[]
  const nonSequential = findNonSequentialSpecIds(specTestIds)
  if (nonSequential) {
    issues.push({
      type: 'suggestion',
      code: 'NON_SEQUENTIAL_IDS',
      message: `Spec IDs in the ${nonSequential.family} family are not sequential (gap between ${nonSequential.previousId} and ${nonSequential.currentId}) — expected when IDs are shared across files`,
    })
  }

  return issues
}

function extractFeatureName(filePath: string): string {
  const relativePath = relative(SPECS_DIR, filePath)
  const parts = relativePath.replace(/\.spec\.ts$/, '').split('/')

  // Remove common prefixes
  if (parts[0] === 'app' || parts[0] === 'api' || parts[0] === 'static') {
    parts.shift()
  }

  return parts.join(' > ') || basename(filePath, '.spec.ts')
}

/**
 * Parse one spec file into its tests + metadata.
 *
 * Exported for `scripts/analyze-criterion-drift.ts`: the spec-ID → title map it
 * compares criteria against must come from this same parser, since the title
 * text (quote handling, truncation) is what the overlap score consumes.
 */
export async function analyzeFile(filePath: string): Promise<SpecFile> {
  const content = await readFile(filePath, 'utf-8')
  const relativePath = relative(SPECS_DIR, filePath)
  const feature = extractFeatureName(filePath)

  // Extract describe label
  const describeMatch = content.match(DESCRIBE_PATTERN)
  const describeLabel = describeMatch?.[2] ?? null

  const tests = extractTests(content, filePath)
  const specTests = tests.filter((t) => t.tag === '@spec')
  const regressionTests = tests.filter((t) => t.tag === '@regression')
  const fixmeTests = tests.filter((t) => t.isFixme)
  const passingTests = tests.filter((t) => !t.isFixme)

  const file: SpecFile = {
    path: filePath,
    relativePath,
    feature,
    tests,
    issues: [],
    metadata: {
      hasDescribe: !!describeLabel,
      describeLabel,
      totalTests: tests.length,
      specTests: specTests.length,
      regressionTests: regressionTests.length,
      fixmeTests: fixmeTests.length,
      passingTests: passingTests.length,
    },
  }

  file.issues = analyzeQuality(file)

  return file
}

function calculateQualityScore(files: SpecFile[]): number {
  if (files.length === 0) return 100

  let totalPoints = 0
  let maxPoints = 0

  for (const file of files) {
    // Points for each test
    for (const test of file.tests) {
      maxPoints += 100

      let testPoints = 0

      // Has spec ID: 20 points
      if (test.id) testPoints += 20

      // Has tag: 10 points
      if (test.tag) testPoints += 10

      // Has GIVEN: 20 points
      if (test.hasGiven) testPoints += 20

      // Has WHEN: 20 points
      if (test.hasWhen) testPoints += 20

      // Has THEN: 20 points
      if (test.hasThen) testPoints += 20

      // Not fixme: 10 points
      if (!test.isFixme) testPoints += 10

      totalPoints += testPoints
    }
  }

  return maxPoints > 0 ? Math.round((totalPoints / maxPoints) * 100) : 100
}

/**
 * Detect duplicate spec IDs across all files.
 * Each spec ID should be unique across the entire test suite.
 */
function detectDuplicateSpecIds(files: SpecFile[]): DuplicateSpecId[] {
  const specIdMap = new Map<string, Array<{ file: string; line: number; testName: string }>>()

  // Collect all spec IDs with their locations
  for (const file of files) {
    for (const test of file.tests) {
      if (test.id) {
        if (!specIdMap.has(test.id)) {
          specIdMap.set(test.id, [])
        }
        specIdMap.get(test.id)!.push({
          file: file.relativePath,
          line: test.lineNumber,
          testName: test.name,
        })
      }
    }
  }

  // Find duplicates (spec IDs that appear more than once)
  const duplicates: DuplicateSpecId[] = []

  for (const [specId, locations] of specIdMap) {
    if (locations.length > 1) {
      duplicates.push({ specId, locations })
    }
  }

  return duplicates.sort((a, b) => a.specId.localeCompare(b.specId))
}

// =============================================================================
// User Story Analysis Functions
// =============================================================================

/**
 * Find all user story markdown files in docs/user-stories/
 *
 * Exported for `scripts/analyze-criterion-drift.ts` — the exclusion list below
 * (research/, reviews/, README/decisions/VISION) defines which files
 * the AC reconciliation ever sees, so the analysis must not re-derive it.
 */
export async function findUserStoryFiles(dir: string): Promise<string[]> {
  const files: string[] = []

  async function walk(currentDir: string) {
    try {
      const entries = await readdir(currentDir, { withFileTypes: true })

      for (const entry of entries) {
        const fullPath = join(currentDir, entry.name)

        if (entry.isDirectory()) {
          // Skip research/ directories: a study may sit there, gitignored, on the machine of
          // whoever wrote it. It is not a user story.
          if (entry.name === 'research') continue
          // Skip reviews/ directories. REVIEWS.md documents a workflow that writes one per
          // recorded walkthrough, on the reviewer's machine and gitignored: this walk reads
          // the disk, so it meets them there, and a findings table carries neither a Feature
          // Area line nor ## US- sections.
          if (entry.name === 'reviews') continue
          await walk(fullPath)
        } else if (isTemplateAppsNonStoryFile(relative(dir, fullPath))) {
          // Template design material (BRAND.md, canvas notes): see TEMPLATE_STORY_FILE.
          continue
        } else if (
          entry.name.endsWith('.md') &&
          entry.name !== 'README.md' &&
          entry.name !== 'decisions.md' &&
          entry.name !== 'VISION.md' &&
          entry.name !== 'REVIEWS.md' &&
          entry.name !== 'review.md' &&
          entry.name !== 'unknown-properties.md'
        ) {
          // Parse all markdown files except the non-user-story documents that live
          // in this tree:
          // - README.md (index), decisions.md (ADR)
          // - VISION.md — a surface's own vision document (the operator console's)
          // - REVIEWS.md / review.md — the video-review workflow runbook and the
          //   findings tables it produces (see the reviews/ skip above)
          // - unknown-properties.md (as-developer/app-schema/) — the excess-property
          //   contract. It states one cross-cutting rule and names the CLI stories
          //   that assert it; it owns no spec file of its own, so the 1-US-to-1-spec
          //   linkage rules do not apply. See DEC-075.
          // None of these describe user stories, so none may be validated for
          // user-story structure.
          files.push(fullPath)
        }
      }
    } catch {
      // Directory doesn't exist or can't be read
    }
  }

  await walk(dir)
  return files.sort()
}

/**
 * Parse a user story markdown file and extract all user stories with their acceptance criteria.
 *
 * Exported for unit testing (see check-progress.test.ts): the AC-table row parse
 * is the seam where an escaped-pipe criterion cell must still yield its spec ID.
 */
export function parseUserStoryFile(content: string, filePath: string): UserStory[] {
  const stories: UserStory[] = []

  // Extract feature area and role from file metadata
  const featureAreaMatch = content.match(FEATURE_AREA_PATTERN)
  const roleMatch = content.match(ROLE_PATTERN)

  // Derive domain from file path (e.g., "as-developer/cli/init-command.md" → "cli")
  const pathParts = filePath.split('/')
  const roleDirIndex = pathParts.findIndex((p) => p.startsWith('as-'))
  const domainPart = roleDirIndex >= 0 ? pathParts[roleDirIndex + 1] : undefined
  const domain = domainPart ?? (pathParts.includes('template-apps') ? 'templates' : 'unknown')
  const featureArea = featureAreaMatch?.[1] || 'unknown'
  const role = roleMatch?.[1]?.trim() || 'unknown'

  // Split content by user story headers (## or ### depending on format).
  const storyBlocks = content
    .split(/(?=^#{2,3}\s+US-)/m)
    .filter((block) => /^#{2,3}\s+US-/.test(block))

  for (const block of storyBlocks) {
    // Extract user story ID and title (## US-AUTH-EMAIL-001: Title or ### US-...)
    const idMatch = block.match(/^#{2,3}\s+(US-[A-Z][A-Z0-9-]+):\s+(.+)$/m)
    if (!idMatch) continue

    const storyId = idMatch[1]
    const title = idMatch[2]?.trim() || ''

    // Extract story text
    const storyMatch = block.match(/\*\*Story\*\*:\s*(.+)$/m)
    const story = storyMatch?.[1]?.trim() || ''

    // Extract status
    const statusMatch = block.match(USER_STORY_STATUS_PATTERN)
    let status: 'complete' | 'partial' | 'not-started' = 'not-started'
    if (statusMatch) {
      const statusChar = statusMatch[1]
      if (statusChar === 'x') status = 'complete'
      else if (statusChar === '~') status = 'partial'
    }

    // Extract acceptance criteria from table.
    //
    // Scope the AC regex to the `### Acceptance Criteria` (or `####`) subsection
    // of each story block. Without scoping, the LAST story block in each file
    // absorbs trailing `## Regression Tests` and `## Coverage Summary` sections
    // and their table rows leak in as ACs of the preceding story — breaking the
    // "all implemented" check with phantom unimplemented IDs.
    //
    // Heading variants supported:
    //   ### Acceptance Criteria
    //   #### Acceptance Criteria
    //   ### Acceptance Criteria (Database Schema)
    // The scope ends at the next h2/h3/h4 header, or at end-of-block.
    const acceptanceCriteria: AcceptanceCriterion[] = []
    const acHeadingMatch = block.match(/^#{3,4}\s+Acceptance\s+Criteria\b/m)
    let acScope = block
    if (acHeadingMatch) {
      const startIdx = acHeadingMatch.index! + acHeadingMatch[0].length
      const remainder = block.slice(startIdx)
      const nextHeadingMatch = remainder.match(/\n#{2,4}\s/)
      acScope = nextHeadingMatch ? remainder.slice(0, nextHeadingMatch.index) : remainder
    }

    // Reset regex state
    ACCEPTANCE_CRITERIA_TABLE_ROW_PATTERN.lastIndex = 0

    // 3-column format: | Spec ID | Criterion | Status |
    // The Status column is a DISPLAY token reconciled by --update-stories
    // (✅ passing, ⏳ fixme, [ ] no spec). It is NOT used for story bucketing:
    // the categorizer keys on the actual spec state (passing vs fixme) of the
    // linked spec IDs in the codebase, so this parsed `status` is informational.
    let acMatch: RegExpExecArray | null
    while ((acMatch = ACCEPTANCE_CRITERIA_TABLE_ROW_PATTERN.exec(acScope)) !== null) {
      const specId = acMatch[1]
      const criterion = acMatch[2]?.trim() || ''
      const statusCell = (acMatch[3] ?? '').trim()
      const acStatus: 'complete' | 'not-started' = /✅|^\[x\]$|^x$/i.test(statusCell)
        ? 'complete'
        : 'not-started'

      if (specId) {
        acceptanceCriteria.push({
          id: specId,
          criterion,
          specTestId: specId,
          schema: '',
          status: acStatus,
        })
      }
    }

    if (storyId) {
      stories.push({
        id: storyId,
        title,
        story,
        status,
        acceptanceCriteria,
        filePath: relative(process.cwd(), filePath),
        domain,
        featureArea,
        role,
      })
    }
  }

  return stories
}

/**
 * Three-way status category for a user story.
 *
 * - `specified-and-implemented` → 🟢 every linked-and-found spec is passing
 * - `specified-not-implemented` → 🟡 the spec EXISTS but ≥1 is still .fixme()
 * - `needs-specification`       → 🔴 no spec linked, or linked but absent
 */
export type StorySpecStatus =
  'specified-and-implemented' | 'specified-not-implemented' | 'needs-specification'

/**
 * Classify a user story by the ACTUAL state of its linked acceptance-criteria
 * spec IDs in the codebase (passing vs .fixme), NOT by the markdown AC checkbox.
 *
 * The AC checkbox (✅/⏳/[ ]) is a DISPLAY token reconciled separately by
 * --update-stories and is intentionally ignored here: a deferred AC (`[ ]`)
 * that nonetheless carries a real .fixme spec is honestly "specified, not
 * implemented" (🟡), not "needs specification" (🔴). Keying off the checkbox
 * made 🟡 unreachable and mis-bucketed fixme-spec'd stories as 🔴.
 *
 * Rules:
 * - No spec IDs linked at all          → needs-specification (🔴)
 * - Linked IDs, none found in codebase → needs-specification (🔴)
 * - Every found spec is passing        → specified-and-implemented (🟢)
 * - ≥1 found spec is still .fixme()    → specified-not-implemented (🟡)
 *
 * @param acSpecIds Spec IDs from ALL of the story's acceptance criteria (any status).
 * @param fixmeSpecIds Spec IDs of tests that exist as `.fixme()`.
 * @param passingSpecIds Spec IDs of tests that exist and are not `.fixme()`.
 */
export function classifyStoryBySpecState(
  acSpecIds: readonly string[],
  fixmeSpecIds: Set<string>,
  passingSpecIds: Set<string>
): StorySpecStatus {
  if (acSpecIds.length === 0) {
    // No spec IDs linked at all - genuinely needs specification (pure
    // documentation / decision US with no executable AC).
    return 'needs-specification'
  }

  // Of the linked AC spec IDs, which ones actually exist as a spec test
  // (passing or fixme) in the codebase?
  const foundSpecIds = acSpecIds.filter((id) => passingSpecIds.has(id) || fixmeSpecIds.has(id))

  if (foundSpecIds.length === 0) {
    // Linked spec IDs but none found in codebase - needs specification.
    return 'needs-specification'
  }
  if (foundSpecIds.every((id) => passingSpecIds.has(id))) {
    // Every linked-and-found spec is passing - implemented.
    return 'specified-and-implemented'
  }
  // At least one linked-and-found spec is still .fixme() - the spec EXISTS
  // but is not yet implemented.
  return 'specified-not-implemented'
}

/**
 * Parse all user story files and return metrics.
 */
async function parseUserStoryFiles(
  files: SpecFile[],
  fixmeSpecIds: Set<string>,
  passingSpecIds: Set<string>
): Promise<UserStoryMetrics> {
  const userStoryFiles = await findUserStoryFiles(USER_STORIES_DIR)
  const allStories: UserStory[] = []

  for (const filePath of userStoryFiles) {
    const content = await readFile(filePath, 'utf-8')
    const stories = parseUserStoryFile(content, relative(process.cwd(), filePath))
    allStories.push(...stories)
  }

  // Categorize stories based on their spec IDs
  const storiesToSpecify: UserStory[] = []
  const storiesSpecifiedNotImplemented: UserStory[] = []
  const storiesSpecifiedAndImplemented: UserStory[] = []

  for (const story of allStories) {
    const acSpecIds = story.acceptanceCriteria
      .map((ac) => ac.specTestId)
      .filter((id): id is string => id !== null)

    switch (classifyStoryBySpecState(acSpecIds, fixmeSpecIds, passingSpecIds)) {
      case 'specified-and-implemented':
        storiesSpecifiedAndImplemented.push(story)
        break
      case 'specified-not-implemented':
        storiesSpecifiedNotImplemented.push(story)
        break
      case 'needs-specification':
        storiesToSpecify.push(story)
        break
    }
  }

  // Calculate percentages
  const total = allStories.length || 1 // Avoid division by zero
  const storiesToSpecifyPercent = Math.round((storiesToSpecify.length / total) * 100)
  const storiesSpecifiedNotImplementedPercent = Math.round(
    (storiesSpecifiedNotImplemented.length / total) * 100
  )
  const storiesSpecifiedAndImplementedPercent = Math.round(
    (storiesSpecifiedAndImplemented.length / total) * 100
  )

  // Total criteria count
  const totalCriteria = allStories.reduce((sum, s) => sum + s.acceptanceCriteria.length, 0)

  // Organize by domain
  const byDomain = new Map<string, UserStory[]>()
  for (const story of allStories) {
    const domain = story.domain.toUpperCase()
    if (!byDomain.has(domain)) {
      byDomain.set(domain, [])
    }
    byDomain.get(domain)!.push(story)
  }

  return {
    totalStories: allStories.length,
    totalCriteria,
    storiesToSpecify,
    storiesToSpecifyPercent,
    storiesSpecifiedNotImplemented,
    storiesSpecifiedNotImplementedPercent,
    storiesSpecifiedAndImplemented,
    storiesSpecifiedAndImplementedPercent,
    byDomain,
  }
}

/**
 * Count the lines of a markdown document that are table rows.
 *
 * Used as the post-condition signature in `updateUserStoryFiles`: prose
 * absorbed into an adjacent table shows up as MORE table lines out than in.
 */
function countMarkdownTableLines(markdown: string): number {
  return markdown.split('\n').filter((line) => line.trimStart().startsWith('|')).length
}

/**
 * Update user story files with test status column in acceptance criteria tables.
 *
 * Status values — an AUTHORING state, never a test result. Nothing in this
 * script runs Playwright, so ✅ cannot and does not mean "this test passed":
 * - ✅ = Test is AUTHORED — a test with this spec ID exists and is not
 *        `.fixme()` (spec ID found in passingSpecIds). It may pass, fail, or
 *        assert nothing at all; this column cannot tell those apart.
 * - ⏳ = Test is .fixme() (spec ID found in fixmeSpecIds)
 * - ❓ = Spec ID not found in codebase
 * - (empty) = No spec ID linked
 */
async function updateUserStoryFiles(
  fixmeSpecIds: Set<string>,
  passingSpecIds: Set<string>,
  /**
   * Criterion-cell reconciliation mode.
   *
   * - `'off'` (default): Status column only — the historical behaviour.
   * - `'conflicts'`: also rewrite the Criterion cell of rows whose criterion
   *   asserts an HTTP status its test contradicts (the hard-error set).
   * - `'all'`: additionally rewrite low-overlap rows.
   *
   * Deliberately NOT driven by `--update-stories`, which CI runs on every push
   * (`.github/workflows/ci.yml`). Coupling the rewrite to that flag would
   * have CI silently mass-edit acceptance criteria and destroy the very
   * evidence the hard error exists to surface.
   */
  syncCriteria: 'off' | 'conflicts' | 'all' = 'off',
  specTitles: ReadonlyMap<string, string> = new Map()
): Promise<{
  updated: number
  unchanged: number
  changes: string[]
  criteriaRewritten: number
  /** Conflicting rows the rewriter could not reach (non-"Criterion" tables). */
  criteriaUnfixable: number
  unfixableRows: string[]
}> {
  const userStoryFiles = await findUserStoryFiles(USER_STORIES_DIR)
  let updated = 0
  let unchanged = 0
  let criteriaRewritten = 0
  let criteriaUnfixable = 0
  const changes: string[] = []
  const unfixableRows: string[] = []

  for (const filePath of userStoryFiles) {
    const content = await readFile(filePath, 'utf-8')

    // Build the per-file criterion replacements: specId → authoritative text
    // taken from the linked test's own title.
    const criterionRewrites = new Map<string, string>()
    if (syncCriteria !== 'off') {
      const relPath = relative(process.cwd(), filePath)
      for (const m of findCriterionTitleMismatches(relPath, content, specTitles)) {
        if (syncCriteria === 'conflicts' && m.kind !== 'status-conflict') continue
        criterionRewrites.set(m.specId, m.title)
      }
      criteriaRewritten += criterionRewrites.size
    }

    const updatedContent = updateAcceptanceCriteriaTables(
      content,
      fixmeSpecIds,
      passingSpecIds,
      criterionRewrites
    )

    // Format before comparing, with the repository formatter (bun fmt,
    // ADR-049). An untouched file is passed through as-is: the Format gate
    // already holds every story file formatted, and skipping the spawn for the
    // files a run leaves alone is what keeps this loop fast.
    const formattedContent =
      updatedContent === content ? content : formatText(updatedContent, filePath)

    // The rewriter only reaches tables whose header literally says "Criterion";
    // the detector is line-based and also sees `| Spec ID | Workflow | Status |`
    // regression tables. Re-run the detector so the shortfall is REPORTED
    // rather than silently under-delivered.
    //
    // Runs on the FORMATTED content — i.e. exactly what lands on disk — so the
    // reported line numbers match the ones the validation pass prints. Checking
    // the pre-Prettier string instead yields off-by-N lines whenever the rewrite
    // changes a table's line count.
    if (criterionRewrites.size > 0) {
      const stillConflicting = findCriterionTitleMismatches(
        relative(process.cwd(), filePath),
        formattedContent,
        specTitles
      ).filter((m) => m.kind === 'status-conflict')
      criteriaUnfixable += stillConflicting.length
      for (const m of stillConflicting) {
        unfixableRows.push(`${m.file}:${m.line} ${m.specId}`)
      }
    }

    // Post-condition: this writer may never CREATE table rows.
    //
    // The whole failure class here is prose being absorbed into an adjacent
    // table — the rewriter drops the blank line that terminates the table, and
    // Prettier then reflows the following paragraph into `| ... |` rows. Every
    // instance of that class has the same signature: more table lines out than
    // in. Legitimate work never does — the rewrite edits cells in place, and
    // Prettier's markdown parser (proseWrap "preserve") never manufactures a
    // row. So this is a tight signature, not a heuristic line count.
    //
    // It THROWS rather than skipping the file: the failure is silent,
    // compounding documentation loss, and CI runs `--update-stories` on every
    // push, so a quiet skip would be indistinguishable from working.
    const before = countMarkdownTableLines(content)
    const after = countMarkdownTableLines(formattedContent)
    if (after > before) {
      throw new Error(
        `--update-stories refused to write ${relative(process.cwd(), filePath)}: ` +
          `table rows went ${before} → ${after}. Non-table content was absorbed into a ` +
          `table (prose reflowed into "| ... |" rows). See updateAcceptanceCriteriaTables.`
      )
    }

    // Compare formatted content with original to detect actual changes
    if (formattedContent !== content) {
      await writeFile(filePath, formattedContent)
      updated++
      changes.push(relative(process.cwd(), filePath))
    } else {
      unchanged++
    }
  }

  return { updated, unchanged, changes, criteriaRewritten, criteriaUnfixable, unfixableRows }
}

/**
 * Update acceptance criteria tables in markdown content to update Status column.
 *
 * Handles tables with 3-column format:
 * | Spec ID | Criterion | Status |
 * | ------- | --------- | ------ |
 * | API-AUTH-SIGN-UP-EMAIL-001 | User receives 200 OK... | [ ] |
 *
 * Updates Status column based on spec test results:
 * | API-AUTH-SIGN-UP-EMAIL-001 | User receives 200 OK... | ✅ |
 *
 * Exported for unit testing (see check-progress.test.ts). The regression there
 * asserts on this function's output AFTER Prettier, because the paragraph-eating
 * defect lived in the interaction between the two, not in either alone.
 */
export function updateAcceptanceCriteriaTables(
  content: string,
  fixmeSpecIds: Set<string>,
  passingSpecIds: Set<string>,
  /**
   * specId → replacement Criterion text. Empty by default, which preserves the
   * historical Status-column-only behaviour exactly.
   */
  criterionRewrites: ReadonlyMap<string, string> = new Map()
): string {
  // Match acceptance criteria tables (header row + separator row + data rows)
  // Header pattern: | Spec ID | Criterion | Status |
  //
  // The data-row group's inter-row whitespace is `[^\S\n]*` (horizontal
  // whitespace only) and NOT `\s*`. Do not "simplify" it back — `\s` matches
  // newlines, so a greedy `\s*` on the LAST row swallowed the blank line that
  // terminates the table, and the replacement below re-emits exactly one `\n`.
  // The blank line was therefore deleted, leaving the following prose paragraph
  // flush against the table; Prettier (called on this function's output by
  // `updateUserStoryFiles`) then read that paragraph as table continuation
  // and reflowed it into `| ... |` rows. One paragraph was destroyed per run,
  // CI runs `--update-stories` on every push, and no quality gate saw it.
  // Regression: check-progress.test.ts → "updateAcceptanceCriteriaTables +
  // Prettier". Same greed also MERGED two blank-line-separated tables into one.
  const tablePattern =
    /(\|\s*Spec\s*ID\s*\|\s*Criterion\s*\|\s*Status\s*)(\s*\|?\s*\n)(\|\s*[-:]+\s*\|\s*[-:]+\s*\|\s*[-:]+\s*)(\s*\|?\s*\n)((?:\|[^\n]+\|[^\S\n]*\n?)+)/gi

  return content.replace(
    tablePattern,
    (
      _match,
      header: string,
      headerEnd: string,
      separator: string,
      separatorEnd: string,
      dataRows: string
    ) => {
      // Process each data row
      const newDataRows = dataRows
        .split('\n')
        .filter((row) => row.trim())
        .map((row) => {
          // Parse the row: | SPEC-ID | Criterion text | Status |
          const rowMatch = row.match(
            /^\|\s*`?([A-Z]+-[A-Z0-9-]+-(?:\d{3}|REGRESSION))`?\s*\|\s*([^|]+)\s*\|(?:\s*[^|]*\s*\|)?$/
          )

          if (!rowMatch) return row

          const specId = rowMatch[1] ?? ''
          // Prefer the linked test's own title when reconciliation is enabled:
          // the test is what actually runs, so it is the authoritative
          // description of the behaviour the ✅ attests to.
          const criterion = criterionRewrites.get(specId) ?? (rowMatch[2]?.trim() || '')

          // Determine status based on spec ID
          let status = '[ ]'
          if (passingSpecIds.has(specId)) {
            status = '✅'
          } else if (fixmeSpecIds.has(specId)) {
            status = '⏳'
          }

          return `| ${specId} | ${criterion} | ${status} |`
        })
        .join('\n')

      return `${header}${headerEnd}${separator}${separatorEnd}${newDataRows}\n`
    }
  )
}

/**
 * Detect spec IDs in E2E tests that are NOT linked to any user story.
 * These are "orphaned" specs that exist without documented requirements.
 *
 * Exported for unit testing (see check-progress.test.ts).
 */
export function detectOrphanedSpecIds(
  files: SpecFile[],
  userStoryMetrics: UserStoryMetrics
): OrphanedSpecId[] {
  // Collect all spec IDs referenced in user stories
  const linkedSpecIds = new Set<string>()

  for (const stories of userStoryMetrics.byDomain.values()) {
    for (const story of stories) {
      for (const ac of story.acceptanceCriteria) {
        if (ac.specTestId) {
          linkedSpecIds.add(ac.specTestId)
        }
      }
    }
  }

  // Find spec IDs in E2E tests that are not in user stories
  // REGRESSION tests are architectural artifacts (combined workflow tests), not individual acceptance criteria
  const orphaned: OrphanedSpecId[] = []

  for (const file of files) {
    for (const test of file.tests) {
      if (test.id && !isRegressionSpecId(test.id) && !linkedSpecIds.has(test.id)) {
        orphaned.push({
          specId: test.id,
          file: file.relativePath,
          line: test.lineNumber,
          testName: test.name,
        })
      }
    }
  }

  return orphaned.sort((a, b) => a.specId.localeCompare(b.specId))
}

/**
 * Calculate TDD automation statistics from git history.
 * Looks for commits with "fix: implement" pattern (TDD workflow commits).
 */
async function calculateTDDAutomationStats(): Promise<TDDAutomationStats> {
  const { exec } = await import('node:child_process')
  const { promisify } = await import('node:util')
  const execAsync = promisify(exec)

  // Pattern to match any commit containing a spec ID (e.g., APP-XXX-001)
  // Matches: "fix: implement APP-XXX-001", "test: activate APP-XXX-001", "feat: implement APP-XXX-001", etc.
  // Whatever surrounds the id in the subject
  const specIdPattern = /([A-Z]+-[A-Z0-9-]+-\d{3})/

  try {
    // Get all spec-related commits in the last 90 days
    // Uses multiple --grep flags (implicit OR) to match:
    // 1. Conventional commits: fix:, test:, feat:, refactor:, chore: with spec IDs
    // 2. TDD pipeline commits: [TDD] Implement <SPEC-ID> | Attempt X/N (#PR)
    // 3. TDD activation commits: test(tdd): activate <SPEC-ID>
    const { stdout } = await execAsync(
      'git log --oneline --since="30 days ago" --extended-regexp' +
        ' --grep="^(fix|test|feat|refactor|chore)(\\([^)]*\\))?:.*[A-Z]+-[A-Z0-9-]+-([0-9]{3}|REGRESSION)"' +
        ' --grep="^\\[TDD\\].*[A-Z]+-[A-Z0-9-]+-([0-9]{3}|REGRESSION)"' +
        ' --grep="^test\\(tdd\\):.*[A-Z]+-[A-Z0-9-]+-([0-9]{3}|REGRESSION)"' +
        ' --format="%H|%aI|%s"',
      { cwd: process.cwd(), maxBuffer: 10 * 1024 * 1024 }
    )

    const commits = stdout
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [hash, date, ...messageParts] = line.split('|')
        const message = messageParts.join('|')
        const match = message?.match(specIdPattern)
        // Detect source: TDD pipeline commits start with "[TDD]" or "test(tdd):"
        // Both are generated by the TDD automation GitHub workflows
        const source: 'tdd-pipeline' | 'manual' =
          message?.startsWith('[TDD]') || message?.startsWith('test(tdd):')
            ? 'tdd-pipeline'
            : 'manual'
        return {
          hash: hash || '',
          date: date || '',
          specId: match?.[1] || null,
          source,
        }
      })
      .filter((c) => c.specId !== null) as Array<{
      hash: string
      date: string
      specId: string
      source: 'tdd-pipeline' | 'manual'
    }>

    // Calculate time-based metrics.
    //
    // ANCHORED ON GIT, NOT ON THE WALL CLOCK: the windows are measured from the
    // LATEST FIX COMMIT's date, so a quiet week does not read as a slow one.
    // `commits` is already sorted newest-first by git; the `?? Date.now()`
    // fallback covers an empty history, where every window is empty.
    const anchorMs = commits[0] ? new Date(commits[0].date).getTime() : Date.now()
    const now = new Date(anchorMs)
    const oneDayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000)
    const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)

    const fixedLast24h = commits.filter((c) => new Date(c.date) >= oneDayAgo).length
    const fixedLast7d = commits.filter((c) => new Date(c.date) >= sevenDaysAgo).length
    const fixedLast30d = commits.filter((c) => new Date(c.date) >= thirtyDaysAgo).length

    // Calculate average fixes per day based on active days only (days with at least 1 fix)
    const activeDaysLast30d = new Set(
      commits.filter((c) => new Date(c.date) >= thirtyDaysAgo).map((c) => c.date.split('T')[0])
    ).size
    const avgFixesPerDay = activeDaysLast30d > 0 ? fixedLast30d / activeDaysLast30d : 0

    // Count by source (within 30-day window)
    const commitsLast30d = commits.filter((c) => new Date(c.date) >= thirtyDaysAgo)
    const fixedByPipeline = commitsLast30d.filter((c) => c.source === 'tdd-pipeline').length
    const fixedManually = commitsLast30d.filter((c) => c.source === 'manual').length

    return {
      totalFixed: fixedLast30d,
      fixedByPipeline,
      fixedManually,
      fixedLast24h,
      fixedLast7d,
      fixedLast30d,
      avgFixesPerDay: Math.round(avgFixesPerDay * 100) / 100,
    }
  } catch {
    // If git command fails, return empty stats
    return {
      totalFixed: 0,
      fixedByPipeline: 0,
      fixedManually: 0,
      fixedLast24h: 0,
      fixedLast7d: 0,
      fixedLast30d: 0,
      avgFixesPerDay: 0,
    }
  }
}

/**
 * Verify progress by cross-referencing GitHub PRs, issues, and commits.
 * Detects discrepancies between what's been fixed and what's still marked as fixme.
 */
async function verifyProgressFromGitHub(
  fixmeSpecIds: Set<string>,
  passingSpecIds: Set<string>
): Promise<VerificationResult> {
  const { exec } = await import('node:child_process')
  const { promisify } = await import('node:util')
  const execAsync = promisify(exec)

  const specIdPattern = /([A-Z]+-[A-Z0-9-]+-\d{3})/g
  const allReferences: GitHubReference[] = []
  const fixedSpecIds = new Set<string>()

  try {
    // 1. Fetch merged PRs with spec IDs (last 90 days)
    const { stdout: prOutput } = await execAsync(
      'gh pr list --state merged --limit 500 --json number,title,mergedAt,url',
      { cwd: process.cwd(), maxBuffer: 10 * 1024 * 1024 }
    )

    const prs = JSON.parse(prOutput) as Array<{
      number: number
      title: string
      mergedAt: string
      url: string
    }>

    for (const pr of prs) {
      const matches = pr.title.matchAll(specIdPattern)
      for (const match of matches) {
        const specId = match[1]
        if (!specId) continue
        allReferences.push({
          type: 'pr',
          number: pr.number,
          title: pr.title,
          specId,
          date: pr.mergedAt,
          url: pr.url,
        })
        fixedSpecIds.add(specId)
      }
    }

    // 2. Fetch closed issues with tdd-spec:completed label
    const { stdout: issueOutput } = await execAsync(
      'gh issue list --state closed --label "tdd-spec:completed" --limit 500 --json number,title,closedAt,url',
      { cwd: process.cwd(), maxBuffer: 10 * 1024 * 1024 }
    )

    const issues = JSON.parse(issueOutput) as Array<{
      number: number
      title: string
      closedAt: string
      url: string
    }>

    for (const issue of issues) {
      const matches = issue.title.matchAll(specIdPattern)
      for (const match of matches) {
        const specId = match[1]
        if (!specId) continue
        allReferences.push({
          type: 'issue',
          number: issue.number,
          title: issue.title,
          specId,
          date: issue.closedAt,
          url: issue.url,
        })
        fixedSpecIds.add(specId)
      }
    }

    // 3. Fetch commits with spec IDs (last 30 days) - all conventional commit types
    const { stdout: commitOutput } = await execAsync(
      'git log --oneline --since="30 days ago" --extended-regexp --grep="[A-Z]+-[A-Z0-9-]+-[0-9]{3}" --format="%H|%aI|%s"',
      { cwd: process.cwd(), maxBuffer: 10 * 1024 * 1024 }
    )

    const commitLines = commitOutput.trim().split('\n').filter(Boolean)
    for (const line of commitLines) {
      const [hash, date, ...messageParts] = line.split('|')
      const message = messageParts.join('|')
      if (!hash || !date || !message) continue

      const matches = message.matchAll(specIdPattern)
      for (const match of matches) {
        const specId = match[1]
        if (!specId) continue
        allReferences.push({
          type: 'commit',
          hash: hash.substring(0, 7),
          title: message,
          specId,
          date,
        })
        fixedSpecIds.add(specId)
      }
    }

    // 4. Detect discrepancies
    const discrepancies: ProgressDiscrepancy[] = []

    // Find specs that have been fixed (in PRs/commits) but are still marked as fixme
    for (const specId of fixedSpecIds) {
      if (fixmeSpecIds.has(specId)) {
        const refs = allReferences.filter((r) => r.specId === specId)
        discrepancies.push({
          specId,
          status: 'still-fixme',
          references: refs,
          suggestion: `Spec ${specId} has been fixed (see PRs/commits) but is still marked as .fixme() in the test file`,
        })
      }
    }

    // Find specs that are passing but not tracked in TDD automation
    for (const specId of passingSpecIds) {
      if (!fixedSpecIds.has(specId)) {
        // This is normal for specs that were never fixme - skip
        // Only flag if we expected it to be tracked
      }
    }

    return {
      allReferences,
      discrepancies,
      fixedSpecIds,
    }
  } catch (error) {
    // `printJournalWarning` supplies the `Warning:` word itself (T41), so the
    // message must not carry its own or the printer would render it twice.
    printJournalWarning(
      'progress',
      `Could not verify progress from GitHub — the PR cross-check was skipped.\n${
        error instanceof Error ? error.message : String(error)
      }`
    )
    return {
      allReferences: [],
      discrepancies: [],
      fixedSpecIds: new Set(),
    }
  }
}

// =============================================================================
// Output Generation
// =============================================================================

/**
 * Bucket a spec's relative path to a domain key: its first path segment
 * (e.g. "specs/auth/x.spec.ts" → "auth").
 *
 * There is one category today: a second product tracked here is one entry in
 * {@link SPEC_CATEGORIES}.
 */
function specDomainBucket(relativePath: string): string {
  const parts = relativePath.split('/')
  return parts[0] || 'root'
}

/** Top-level category a domain belongs to — the Sovrium binary, the only one. */
type SpecCategory = 'sovrium'
function specCategory(_domain: string): SpecCategory {
  return 'sovrium'
}

/** Ordered category metadata for rendering. */
const SPEC_CATEGORIES: readonly { key: SpecCategory; label: string; emoji: string }[] = [
  { key: 'sovrium', label: 'Sovrium Binary', emoji: '🧩' },
]

/** Partition domain summaries by category, preserving input order. */
function partitionDomainSummariesByCategory(
  summaries: DomainSummary[]
): Record<SpecCategory, DomainSummary[]> {
  const out: Record<SpecCategory, DomainSummary[]> = { sovrium: [] }
  for (const summary of summaries) {
    // DomainSummary.domain is upper-cased (e.g. "TABLES/VIEWS"); specCategory lower-cases.
    out[specCategory(summary.domain)].push(summary)
  }
  return out
}

/** Aggregate file/test/passing rollup for a category's domain summaries. */
function categoryRollup(summaries: DomainSummary[]): {
  totalFiles: number
  totalTests: number
  passingTests: number
  progressPercent: number
} {
  const totalFiles = summaries.reduce((s, d) => s + d.totalFiles, 0)
  const totalTests = summaries.reduce((s, d) => s + d.totalTests, 0)
  const passingTests = summaries.reduce((s, d) => s + d.passingTests, 0)
  const progressPercent = totalTests > 0 ? Math.round((passingTests / totalTests) * 100) : 100
  return { totalFiles, totalTests, passingTests, progressPercent }
}

/**
 * Calculate domain-level summaries for the Table of Contents and rollup display.
 */
function calculateDomainSummaries(files: SpecFile[]): DomainSummary[] {
  const byDomain = new Map<string, SpecFile[]>()

  for (const file of files) {
    const domain = specDomainBucket(file.relativePath)
    if (!byDomain.has(domain)) {
      byDomain.set(domain, [])
    }
    byDomain.get(domain)!.push(file)
  }

  const summaries: DomainSummary[] = []

  for (const [domain, domainFiles] of byDomain) {
    const totalTests = domainFiles.reduce((sum, f) => sum + f.metadata.totalTests, 0)
    const passingTests = domainFiles.reduce((sum, f) => sum + f.metadata.passingTests, 0)
    const fixmeTests = domainFiles.reduce((sum, f) => sum + f.metadata.fixmeTests, 0)
    const progressPercent = totalTests > 0 ? Math.round((passingTests / totalTests) * 100) : 100

    summaries.push({
      domain: domain.toUpperCase(),
      totalFiles: domainFiles.length,
      totalTests,
      passingTests,
      fixmeTests,
      progressPercent,
      files: domainFiles,
    })
  }

  // Sort by domain name for consistent ordering
  return summaries.sort((a, b) => a.domain.localeCompare(b.domain))
}

function generateMarkdown(state: SpecState, docsCoverage: StoryCoverage): string {
  const lines: string[] = []

  // Calculate domain summaries for TOC and rollups
  const domainSummaries = calculateDomainSummaries(state.files)

  // Calculate key metrics.
  //
  // AUTHORING, NOT VERIFICATION. `totalPassing` is the count of tests that
  // exist and are not `.fixme()` — see `passingSpecIds` and the JSDoc of
  // `classifyStoryBySpecState`. Nothing here runs Playwright, so this ratio
  // cannot distinguish a spec that passes from one that asserts nothing. The
  // rendered labels say "Authored" for exactly that reason; do not restore the
  // word "passing" to a user-visible string without also making it true.
  const authoredPercent = Math.round(
    (state.summary.totalPassing / Math.max(state.summary.totalTests, 1)) * 100
  )
  const progressFilled = Math.round(authoredPercent / 5)
  const progressEmpty = 20 - progressFilled

  // ==========================================================================
  // HEADER
  // ==========================================================================
  lines.push('# Spec Progress Report')
  lines.push('')
  // NO `> Generated: <ISO>` line. It would make this file differ on every run of
  // an unchanged tree.
  lines.push(
    '> Auto-generated by `bun run progress` • Track test coverage and implementation progress'
  )
  lines.push('')

  // ==========================================================================
  // EXECUTIVE SUMMARY (consolidated table - no prose duplication)
  // ==========================================================================
  lines.push('## 🎯 Executive Summary')
  lines.push('')
  // Counts only: no label or colour judges them, here or in the feature breakdown.
  lines.push('| Category | Metric |')
  lines.push('|----------|--------|')
  lines.push(
    `| **Authored** | [${'█'.repeat(progressFilled)}${'░'.repeat(progressEmpty)}] ${authoredPercent}% (${state.summary.totalPassing}/${state.summary.totalTests} tests) |`
  )
  lines.push(`| **Quality Score** | ${state.summary.qualityScore}% |`)
  lines.push('')

  // ==========================================================================
  // TABLE OF CONTENTS
  // ==========================================================================
  lines.push('## 📑 Table of Contents')
  lines.push('')
  lines.push('- [Executive Summary](#-executive-summary)')
  lines.push('- [Next Steps](#-next-steps)')
  lines.push('- [Detailed Metrics](#-detailed-metrics)')
  lines.push('- [User Stories Metrics](#-user-stories-metrics)')
  if (state.tddQueue.length > 0) lines.push('- [Remaining Specs](#-remaining-specs)')
  lines.push('- [Feature Breakdown](#-feature-breakdown)')
  {
    const tocByCategory = partitionDomainSummariesByCategory(domainSummaries)
    for (const cat of SPEC_CATEGORIES) {
      const catSummaries = tocByCategory[cat.key]
      if (catSummaries.length === 0) continue
      const roll = categoryRollup(catSummaries)
      lines.push(
        `  - **${cat.emoji} ${cat.label}** • ${roll.progressPercent}% (${roll.totalFiles} files)`
      )
      for (const domain of catSummaries) {
        lines.push(
          `    - [${domain.domain}](#${domain.domain.toLowerCase()}) • ${domain.progressPercent}% (${domain.totalFiles} files)`
        )
      }
    }
  }
  lines.push('')

  // ==========================================================================
  // NEXT STEPS (Actionable)
  // ==========================================================================
  lines.push('## 🎯 Next Steps')
  lines.push('')

  // Priority 1 - Immediate Action (duplicate spec IDs only)
  if (state.duplicateSpecIds.length > 0) {
    lines.push('### 🚨 Priority 1 - Immediate Action')
    lines.push('')
    lines.push(
      `- **Fix ${state.duplicateSpecIds.length} duplicate spec IDs** - Critical for TDD queue`
    )
    for (const dup of state.duplicateSpecIds.slice(0, 3)) {
      lines.push(`  - \`${dup.specId}\` appears ${dup.locations.length} times`)
    }
    lines.push('')
  }

  // Priority 2 - Ongoing
  lines.push('### 📋 Priority 3 - Ongoing')
  lines.push('')
  lines.push(`- **${state.summary.totalFixme} tests remaining** - implementation in progress`)
  lines.push(
    `- **Quality gate** - Keep quality score above 85% (current: ${state.summary.qualityScore}%)`
  )
  lines.push('')

  // ==========================================================================
  // DETAILED METRICS
  // ==========================================================================
  lines.push('## 📊 Detailed Metrics')
  lines.push('')
  lines.push('| Metric | Value |')
  lines.push('|--------|-------|')
  lines.push(`| **Quality Score** | ${state.summary.qualityScore}% |`)
  lines.push(`| Total Files | ${state.summary.totalFiles} |`)
  lines.push(`| Total Tests | ${state.summary.totalTests} |`)
  lines.push(`| @spec Tests | ${state.summary.totalSpecs} |`)
  lines.push(`| @regression Tests | ${state.summary.totalRegressions} |`)
  lines.push(`| ✅ Authored | ${state.summary.totalPassing} |`)
  lines.push(`| ⏸️ Fixme | ${state.summary.totalFixme} |`)
  if (state.summary.duplicateSpecIds > 0) {
    lines.push(`| 🔄 Duplicate IDs | ${state.summary.duplicateSpecIds} |`)
  }
  if (state.summary.orphanedSpecIds > 0) {
    lines.push(`| 🔗 Orphaned Spec IDs | ${state.summary.orphanedSpecIds} |`)
  }
  lines.push('')
  lines.push(
    '> **Authoring metric** — counts specs that exist and are not `.fixme()`. It says nothing about whether they pass, or whether they could fail. Nothing in `bun run progress` executes Playwright.'
  )
  lines.push('')

  // Progress bar removed - now only in Executive Summary to avoid redundancy

  // ==========================================================================
  // USER STORIES METRICS
  // ==========================================================================
  if (state.userStoryMetrics && state.userStoryMetrics.totalStories > 0) {
    const metrics = state.userStoryMetrics

    lines.push('## 📋 User Stories Metrics')
    lines.push('')
    lines.push('| Category | Count | Percentage |')
    lines.push('|----------|-------|------------|')
    lines.push(`| **Total User Stories** | ${metrics.totalStories} | - |`)
    lines.push(`| **Total Spec IDs** | ${metrics.totalCriteria} | - |`)
    lines.push(
      `| 🟢 Specified & Implemented | ${metrics.storiesSpecifiedAndImplemented.length} | ${metrics.storiesSpecifiedAndImplementedPercent}% |`
    )
    lines.push(
      `| 🟡 Specified, Not Implemented | ${metrics.storiesSpecifiedNotImplemented.length} | ${metrics.storiesSpecifiedNotImplementedPercent}% |`
    )
    lines.push(
      `| 🔴 Needs Specification | ${metrics.storiesToSpecify.length} | ${metrics.storiesToSpecifyPercent}% |`
    )
    lines.push('')

    // Progress bar for user story coverage
    const implementedPercent = metrics.storiesSpecifiedAndImplementedPercent
    const implementedFilled = Math.round(implementedPercent / 5)
    const implementedEmpty = 20 - implementedFilled
    lines.push(
      `**User Story Coverage**: [${'█'.repeat(implementedFilled)}${'░'.repeat(implementedEmpty)}] ${implementedPercent}%`
    )
    lines.push('')

    // Breakdown by domain, grouped by category (the Sovrium binary alone since ADR-038)
    if (metrics.byDomain.size > 0) {
      lines.push('### By Domain')
      lines.push('')

      const domainRow = (domain: string, stories: UserStory[]): string => {
        const specified = stories.filter((s) =>
          s.acceptanceCriteria.some((ac) => ac.specTestId !== null)
        ).length
        // "Authored", not "implemented": `storiesSpecifiedAndImplemented` is
        // derived from `passingSpecIds`, whose only criterion is that a test
        // with the ID exists and is not `.fixme()`.
        const authored = stories.filter((s) =>
          metrics.storiesSpecifiedAndImplemented.includes(s)
        ).length
        const authoredPercent =
          stories.length > 0 ? Math.round((authored / stories.length) * 100) : 0
        // `Documented` counts the AUTHORED stories an article cites, not every
        // story: the coverage contract asks that every IMPLEMENTED story have an
        // article, and demanding one for a `test.fixme()` placeholder would ask
        // the manual to describe behaviour that does not exist yet.
        const documented = documentedCell(
          docsCoverage,
          stories.filter((s) => metrics.storiesSpecifiedAndImplemented.includes(s)).map((s) => s.id)
        )
        return `| ${domain} | ${stories.length} | ${specified} | ${authored} | ${authoredPercent}% | ${documented} |`
      }

      for (const cat of SPEC_CATEGORIES) {
        const catEntries = [...metrics.byDomain.entries()].filter(
          ([domain]) => specCategory(domain) === cat.key
        )
        if (catEntries.length === 0) continue
        lines.push(`**${cat.emoji} ${cat.label}**`)
        lines.push('')
        lines.push('| Domain | Stories | Specified | Authored | Authored % | Documented |')
        lines.push('|--------|---------|-----------|----------|------------|------------|')
        for (const [domain, stories] of catEntries) {
          lines.push(domainRow(domain, stories))
        }
        lines.push('')
      }
    }

    // Stories needing specification
    if (metrics.storiesToSpecify.length > 0) {
      lines.push('<details>')
      lines.push(
        `<summary>🔴 Stories Needing Specification (${metrics.storiesToSpecify.length})</summary>`
      )
      lines.push('')
      for (const story of metrics.storiesToSpecify.slice(0, 20)) {
        lines.push(`- **${story.id}**: ${story.title}`)
        lines.push(`  - File: \`${story.filePath}\``)
        lines.push(`  - Domain: ${story.domain} > ${story.featureArea} > ${story.role}`)
      }
      if (metrics.storiesToSpecify.length > 20) {
        lines.push(`- … and ${metrics.storiesToSpecify.length - 20} more`)
      }
      lines.push('')
      lines.push('</details>')
      lines.push('')
    }

    // Stories specified but not implemented
    if (metrics.storiesSpecifiedNotImplemented.length > 0) {
      lines.push('<details>')
      lines.push(
        `<summary>🟡 Stories Specified but Not Implemented (${metrics.storiesSpecifiedNotImplemented.length})</summary>`
      )
      lines.push('')
      for (const story of metrics.storiesSpecifiedNotImplemented.slice(0, 20)) {
        const specIds = story.acceptanceCriteria
          .map((ac) => ac.specTestId)
          .filter((id): id is string => id !== null)
        lines.push(`- **${story.id}**: ${story.title}`)
        lines.push(`  - Spec IDs: ${specIds.map((id) => `\`${id}\``).join(', ')}`)
        lines.push(`  - File: \`${story.filePath}\``)
      }
      if (metrics.storiesSpecifiedNotImplemented.length > 20) {
        lines.push(`- … and ${metrics.storiesSpecifiedNotImplemented.length - 20} more`)
      }
      lines.push('')
      lines.push('</details>')
      lines.push('')
    }
  }

  // Schema Structure and Orphaned Spec IDs removed — these are quality warnings,
  // now reported in SPEC-WARNINGS.md instead of progress reporting.

  // ==========================================================================
  // REMAINING SPECS
  // ==========================================================================
  if (state.tddQueue.length > 0) {
    const queuePreviewCount = 20
    lines.push('## 📋 Remaining Specs')
    lines.push('')
    lines.push(`${state.tddQueue.length} specs to implement.`)
    lines.push('')
    lines.push(
      '> Suggested order: APP → MIG → STATIC → API → ADMIN; within each domain, by dependency chain or alphabetically.'
    )
    lines.push('')
    lines.push('| # | Spec ID | Description | File |')
    lines.push('|---|---------|-------------|------|')
    for (let i = 0; i < Math.min(queuePreviewCount, state.tddQueue.length); i++) {
      const item = state.tddQueue[i]!
      lines.push(
        `| ${i + 1} | \`${item.specId}\` | ${item.description} | \`${item.file}:${item.line}\` |`
      )
    }
    if (state.tddQueue.length > queuePreviewCount) {
      lines.push(`| ... | *${state.tddQueue.length - queuePreviewCount} more* | | |`)
    }
    lines.push('')
  }

  // ==========================================================================
  // STRUCTURAL ISSUES (Duplicate IDs)
  // ==========================================================================
  if (state.duplicateSpecIds.length > 0) {
    lines.push('## ⚡ Structural Issues')
    lines.push('')

    // Duplicate Spec IDs
    lines.push('### ❌ Duplicate Spec IDs')
    lines.push('')
    lines.push('> **CRITICAL**: Each spec ID must be unique. Duplicates break TDD queue.')
    lines.push('')

    for (const dup of state.duplicateSpecIds) {
      lines.push(`**\`${dup.specId}\`** (${dup.locations.length} occurrences)`)
      for (const loc of dup.locations) {
        lines.push(`- \`${loc.file}:${loc.line}\``)
      }
      lines.push('')
    }
  }

  // ==========================================================================
  // FEATURE BREAKDOWN (with domain rollups)
  // ==========================================================================
  lines.push('## 📁 Feature Breakdown')
  lines.push('')

  const breakdownByCategory = partitionDomainSummariesByCategory(domainSummaries)
  for (const cat of SPEC_CATEGORIES) {
    const catSummaries = breakdownByCategory[cat.key]
    if (catSummaries.length === 0) continue
    const catRoll = categoryRollup(catSummaries)
    lines.push('---')
    lines.push('')
    lines.push(
      `### ${cat.emoji} ${cat.label} — ${catRoll.progressPercent}% · ${catRoll.totalFiles} files · ${catRoll.passingTests}/${catRoll.totalTests} authored`
    )
    lines.push('')

    for (const domain of catSummaries) {
      const domainProgressFilled = Math.round(domain.progressPercent / 5)
      const domainProgressEmpty = 20 - domainProgressFilled

      lines.push(`#### ${domain.domain}`)
      lines.push('')
      lines.push(
        `**${domain.totalFiles} files** | **${domain.totalTests} tests** | [${'█'.repeat(domainProgressFilled)}${'░'.repeat(domainProgressEmpty)}] ${domain.progressPercent}%`
      )
      lines.push('')

      lines.push('<details>')
      lines.push(
        `<summary>View ${domain.domain} specs (${domain.totalFiles} files, ${domain.passingTests}/${domain.totalTests} authored)</summary>`
      )
      lines.push('')

      for (const file of domain.files) {
        const statusEmoji = file.metadata.fixmeTests > 0 ? '🚧' : '✅'

        const fileProgress =
          file.metadata.totalTests > 0
            ? Math.round((file.metadata.passingTests / file.metadata.totalTests) * 100)
            : 100

        lines.push(`##### ${statusEmoji} ${file.feature} (${fileProgress}%)`)
        lines.push('')
        lines.push(`📁 \`${file.relativePath}\``)
        lines.push('')

        if (file.metadata.describeLabel) {
          lines.push(`**${file.metadata.describeLabel}**`)
          lines.push('')
        }

        // Compact stats with progress
        lines.push(
          `**${file.metadata.passingTests}/${file.metadata.totalTests}** authored | ${file.metadata.fixmeTests} fixme | ${file.metadata.specTests} @spec | ${file.metadata.regressionTests} @regression`
        )
        lines.push('')

        // Test list
        if (file.tests.length > 0) {
          lines.push('<details>')
          lines.push('<summary>Tests</summary>')
          lines.push('')

          for (const test of file.tests) {
            const statusIcon = test.isFixme ? '⏸️' : '✅'
            const tagBadge = test.tag ? `\`${test.tag}\`` : ''
            const gwtStatus = [
              test.hasGiven ? 'G' : '~G~',
              test.hasWhen ? 'W' : '~W~',
              test.hasThen ? 'T' : '~T~',
            ].join('/')

            lines.push(`${statusIcon} **${test.id || 'NO-ID'}** ${tagBadge}`)
            lines.push(`   ${test.name}`)
            lines.push(`   \`${gwtStatus}\` Line ${test.lineNumber}`)
            lines.push('')
          }

          lines.push('</details>')
          lines.push('')
        }
      }

      lines.push('</details>')
      lines.push('')
    }
  }

  // Quick Reference removed — documentation material belongs in CLAUDE.md and testing strategy docs,
  // not in a progress report.

  return lines.join('\n')
}

// =============================================================================
// FEATURES.md Progress Tracking + Priority Compilation
// =============================================================================

/**
 * Update FEATURES.md with implementation progress and compile priority config.
 *
 * For each US-ID in FEATURES.md:
 * 1. Find all spec IDs from linked user story AC tables
 * 2. Count passing vs total → produce "N/M" progress string
 * 3. Update the Progress column in FEATURES.md
 * 4. Build the spec-prefix-to-US-ID map for the priority calculator
 * 5. Compile feature-priorities.generated.ts
 */
async function updateFeaturesProgress(
  userStoryMetrics: UserStoryMetrics,
  fixmeSpecIds: Set<string>,
  passingSpecIds: Set<string>
): Promise<void> {
  say('')
  say('Updating FEATURES.md progress and compiling priorities…')

  const featuresPath = join(USER_STORIES_DIR, 'FEATURES.md')
  let content: string
  try {
    content = await readFile(featuresPath, 'utf-8')
  } catch {
    say('  FEATURES.md not found, skipping')
    return
  }

  const parsed = parseFeaturesMd(content)
  if (parsed.entries.length === 0) {
    say('  No features parsed from FEATURES.md')
    return
  }

  // Collect all stories from all categories
  const allStories = [
    ...userStoryMetrics.storiesSpecifiedAndImplemented,
    ...userStoryMetrics.storiesSpecifiedNotImplemented,
    ...userStoryMetrics.storiesToSpecify,
  ]

  // Build US-ID → spec IDs mapping from user story AC tables
  // US-IDs in FEATURES.md use prefix matching (e.g., US-AUTH-AUTH-STRATEGIES matches
  // story IDs like US-AUTH-AUTH-STRATEGIES-001)
  const usIdToSpecIds = new Map<string, string[]>()
  const specPrefixToUsId = new Map<string, string>()

  for (const entry of parsed.entries) {
    const matchingStories = allStories.filter(
      (s) => s.id === entry.usId || s.id.startsWith(entry.usId + '-')
    )

    const specIds: string[] = []
    for (const story of matchingStories) {
      for (const ac of story.acceptanceCriteria) {
        if (ac.specTestId) {
          specIds.push(ac.specTestId)

          // Build spec prefix → US-ID map
          // Strip test number: APP-AUTH-STRATEGIES-001 → APP-AUTH-STRATEGIES
          // Strip numeric ordinal, then any -REGRESSION[-N] suffix (N is the
          // split-parallel-regression sibling index, e.g. -REGRESSION-1).
          const prefix = ac.specTestId.replace(/-\d{3}$/, '').replace(/-REGRESSION(-\d+)?$/, '')
          // Prefer the most specific (longest) US-ID for each prefix.
          // Parent US-IDs like US-TABLES-FIELD-TYPES greedily match child stories
          // (e.g., US-TABLES-FIELD-TYPES-AI-AI-TAG). Without this check, the parent
          // claims AI spec prefixes as Phase 0 instead of the correct Phase 3.
          const existing = specPrefixToUsId.get(prefix)
          if (!existing || entry.usId.length > existing.length) {
            specPrefixToUsId.set(prefix, entry.usId)
          }
        }
      }
    }

    if (specIds.length > 0) {
      usIdToSpecIds.set(entry.usId, specIds)
    }
  }

  // Calculate the AUTHORED ratio for each US-ID.
  //
  // `passingSpecIds` means "a test with this ID exists and is not `.fixme()`" —
  // nothing here executes Playwright. So `NN/NN` in the FEATURES.md Progress
  // column means every linked spec is AUTHORED, not that every linked spec
  // passes. See the Detailed Metrics note in SPEC-PROGRESS.md.
  const updates = new Map<string, { progress: string }>()
  for (const [usId, specIds] of usIdToSpecIds) {
    const total = specIds.length
    const authored = specIds.filter((id) => passingSpecIds.has(id)).length
    updates.set(usId, { progress: `${authored}/${total}` })
  }

  // Update FEATURES.md with progress
  if (updates.size > 0) {
    const updatedContent = updateFeaturesMd(content, updates)
    if (updatedContent !== content) {
      const formattedContent = formatText(updatedContent, featuresPath)
      await writeFile(featuresPath, formattedContent, 'utf-8')
      say(`  Updated progress for ${updates.size} features in FEATURES.md`)
    } else {
      say('  FEATURES.md progress unchanged')
    }
  }

  // Compile priority config
  const projectRoot = join(USER_STORIES_DIR, '..', '..')
  const result = await compilePrioritiesSafe(projectRoot, specPrefixToUsId, true)
  if (result) {
    say(
      `  Compiled priorities: ${result.featureCount} features, ${result.dependencyCount} dependencies`
    )
    if (result.configUpdated) {
      say('  Updated feature-priorities.generated.ts')
    }
    say(`  Spec prefix mappings: ${specPrefixToUsId.size} prefixes`)
  }
}

// =============================================================================
// Main
// =============================================================================

async function main() {
  const args = process.argv.slice(2)
  refuseUnknownProgressFlags(args, printStderr)
  const filterPattern = args.find((a) => a.startsWith('--filter='))?.replace('--filter=', '')
  const showFixmeOnly = args.includes('--fixme')
  const verifyProgress = args.includes('--verify-progress')
  const shouldUpdateStories = args.includes('--update-stories')
  // Criterion-cell reconciliation is opt-in and separate from --update-stories
  // (which CI runs on every push). See updateUserStoryFiles for the rationale.
  const syncCriteria: 'off' | 'conflicts' | 'all' = args.includes('--sync-criteria-all')
    ? 'all'
    : args.includes('--sync-criteria')
      ? 'conflicts'
      : 'off'
  const strictMode = args.includes('--strict')
  const noError = args.includes('--no-error')
  const skipStories = args.includes('--skip-stories')
  const skipSchema = args.includes('--skip-schema')
  const skipRegressionPlaceholders = args.includes('--skip-regression-placeholders')
  const skipAntiEnumeration = args.includes('--skip-anti-enumeration')

  withTag('specs')
  say('Analyzing spec files…')
  say('')

  // Find all spec files
  let specFiles = await findSpecFiles(SPECS_DIR)

  if (filterPattern) {
    // Escape special regex characters to prevent ReDoS attacks (CWE-400/CWE-730)
    const escapedPattern = filterPattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const regex = new RegExp(escapedPattern)
    specFiles = specFiles.filter((f) => regex.test(f))
    say(`Filtered to ${specFiles.length} files matching: ${filterPattern}`)
  } else {
    say(`Found ${specFiles.length} spec files`)
  }

  // Analyze each file
  const analyzedFiles: SpecFile[] = []

  for (const filePath of specFiles) {
    const file = await analyzeFile(filePath)
    analyzedFiles.push(file)
  }

  // Calculate summary
  const totalTests = analyzedFiles.reduce((sum, f) => sum + f.metadata.totalTests, 0)
  const totalSpecs = analyzedFiles.reduce((sum, f) => sum + f.metadata.specTests, 0)
  const totalRegressions = analyzedFiles.reduce((sum, f) => sum + f.metadata.regressionTests, 0)
  const totalFixme = analyzedFiles.reduce((sum, f) => sum + f.metadata.fixmeTests, 0)
  const totalPassing = analyzedFiles.reduce((sum, f) => sum + f.metadata.passingTests, 0)

  const qualityScore = calculateQualityScore(analyzedFiles)
  const duplicateSpecIds = detectDuplicateSpecIds(analyzedFiles)
  const tddAutomation = await calculateTDDAutomationStats()

  // Collect fixme and passing spec IDs for user story analysis
  const fixmeSpecIds = new Set<string>()
  const passingSpecIds = new Set<string>()
  // specId → test title. Consumed by the criterion↔title reconciliation (both
  // the validation pass and the optional --sync-criteria rewrite), so it is
  // built here, ahead of BOTH consumers. First writer wins; duplicate IDs are
  // separately reported as DUPLICATE_SPEC_ID.
  const specTitles = new Map<string, string>()

  for (const file of analyzedFiles) {
    for (const test of file.tests) {
      if (test.id) {
        if (test.isFixme) {
          fixmeSpecIds.add(test.id)
        } else {
          passingSpecIds.add(test.id)
        }
        if (!specTitles.has(test.id)) specTitles.set(test.id, test.name)
      }
    }
  }

  // Build TDD queue: fixme specs sorted by pipeline priority
  const tddQueue: TDDQueueItem[] = []
  for (const file of analyzedFiles) {
    for (const test of file.tests) {
      if (test.isFixme && test.id) {
        // Extract description from test name (everything after "SPEC-ID: ")
        const descMatch = test.name.match(/[A-Z]+-[A-Z-]+-(?:\d{3}|REGRESSION(?:-\d+)?):\s*(.+)/)
        const description = descMatch?.[1]?.trim() ?? test.name
        tddQueue.push({
          specId: test.id,
          description,
          file: file.relativePath,
          line: test.lineNumber,
          priority: calculateSpecPriority(test.id, {
            file: file.relativePath,
            line: test.lineNumber,
          }),
        })
      }
    }
  }
  tddQueue.sort((a, b) => a.priority - b.priority || a.specId.localeCompare(b.specId))

  // Parse user stories and calculate metrics
  withTag('user-stories')
  say('Analyzing user stories…')
  const userStoryMetrics = await parseUserStoryFiles(analyzedFiles, fixmeSpecIds, passingSpecIds)
  const orphanedSpecIds = detectOrphanedSpecIds(analyzedFiles, userStoryMetrics)

  // Add duplicate spec ID errors to the respective files
  for (const dup of duplicateSpecIds) {
    for (const loc of dup.locations) {
      const file = analyzedFiles.find((f) => f.relativePath === loc.file)
      if (file) {
        file.issues.push({
          type: 'error',
          code: 'DUPLICATE_SPEC_ID',
          message: `Spec ID "${dup.specId}" is duplicated (also in: ${
            dup.locations
              .filter((l) => l.file !== loc.file)
              .map((l) => l.file)
              .join(', ') || 'same file'
          })`,
          line: loc.line,
          testId: dup.specId,
        })
      }
    }
  }

  // Recalculate error counts after adding duplicate errors
  const allIssuesWithDuplicates = analyzedFiles.flatMap((f) => f.issues)
  const errorsWithDuplicates = allIssuesWithDuplicates.filter((i) => i.type === 'error').length
  const warningsWithDuplicates = allIssuesWithDuplicates.filter((i) => i.type === 'warning').length
  const suggestionsWithDuplicates = allIssuesWithDuplicates.filter(
    (i) => i.type === 'suggestion'
  ).length

  // Validate schema structure (runs before state construction so markdown report includes it)
  let earlySchemaStructure: SchemaStructureResult | null = null
  let earlySchemaIssues: StoryValidationIssue[] = []
  if (!skipSchema) {
    const structureValidation = await validateSchemaStructure()
    earlySchemaStructure = structureValidation.result
    earlySchemaIssues = structureValidation.issues
  }

  const state: SpecState = {
    summary: {
      totalFiles: analyzedFiles.length,
      totalTests,
      totalSpecs,
      totalRegressions,
      totalFixme,
      totalPassing,
      qualityScore,
      duplicateSpecIds: duplicateSpecIds.length,
      orphanedSpecIds: orphanedSpecIds.length,
      issuesByType: {
        errors: errorsWithDuplicates,
        warnings: warningsWithDuplicates,
        suggestions: suggestionsWithDuplicates,
      },
    },
    files: analyzedFiles,
    duplicateSpecIds,
    orphanedSpecIds,
    tddQueue,
    userStoryMetrics,
    schemaStructure: earlySchemaStructure,
  }

  // Update user story files with test status if --update-stories flag is present
  if (shouldUpdateStories || syncCriteria !== 'off') {
    say('')
    say(
      syncCriteria === 'off'
        ? 'Updating user story files with test status…'
        : `Updating user story files with test status + criterion sync (${syncCriteria})…`
    )

    const { updated, unchanged, changes, criteriaRewritten, criteriaUnfixable, unfixableRows } =
      await updateUserStoryFiles(fixmeSpecIds, passingSpecIds, syncCriteria, specTitles)

    if (criteriaRewritten > 0) {
      say(`   Rewrote ${criteriaRewritten} Criterion cell(s) from their test titles`)
    }
    if (criteriaUnfixable > 0) {
      say(`   ${criteriaUnfixable} conflicting row(s) could NOT be auto-fixed — these sit in a`)
      say(
        `      "| Spec ID | Workflow | Status |" table, which the rewriter does not touch. Fix by hand:`
      )
      for (const row of unfixableRows) say(`        ${row}`)
    }

    if (updated === 0) {
      say('No user story files needed updates')
    } else {
      say('')
      for (const change of changes) {
        say(`  Updated: ${change}`)
      }
      say('')
      say(`Updated ${updated} file(s), ${unchanged} unchanged`)
    }

    // Update FEATURES.md progress and compile priority config
    await updateFeaturesProgress(userStoryMetrics, fixmeSpecIds, passingSpecIds)

    // Reload the freshly-generated priority config and re-sort the TDD queue.
    // Without this, the queue uses stale module-level imports from before the
    // config was regenerated (ES module imports are cached per-process).
    await reloadGeneratedConfig()
    for (const item of state.tddQueue) {
      item.priority = calculateSpecPriority(item.specId, {
        file: item.file,
        line: item.line,
      })
    }
    state.tddQueue.sort((a, b) => a.priority - b.priority || a.specId.localeCompare(b.specId))
  }

  // ── User Story → Docs Coverage (ADR-035 D9) ──
  //
  // Every story the product actually implements must be cited by exactly one
  // manifest article. Two classes are ERRORS today because they are manifest
  // defects with no backlog to drain — an id no heading defines, and an id two
  // articles claim. The coverage SHORTFALL is a suggestion with a ratchet,
  // because hundreds of stories are waiting for their article and a gate that
  // has to be skipped teaches its reader to skip the next one. The `--strict`
  // flip lands when the count reaches the denominator.
  const docsCoverage = analyseStoryCoverage(process.cwd())
  if (docsCoverage.walked < MIN_STORIES_WALKED) {
    // A FLOOR on the walk, not on the findings. A renamed role folder empties
    // the denominator, and "0 uncited" then reads exactly like full coverage.
    throw new Error(
      `docs coverage walked ${docsCoverage.walked} user stor(y/ies), under the floor of ` +
        `${MIN_STORIES_WALKED}. The walk lost a role folder, so every story left the ` +
        'denominator and the coverage report is measuring nothing.'
    )
  }
  // `--refreeze-docs-coverage` is how the ratchet moves UP. It is a flag rather
  // than a side effect of a green run, because a ratchet that refreezes itself
  // ratchets nothing: the one thing it has to refuse is a silent drop, and a
  // run that rewrites the floor before reading it cannot.
  if (args.includes('--refreeze-docs-coverage')) {
    writeStoryCoverageBaseline(process.cwd(), docsCoverage)
    say(`Refroze the docs-coverage ratchet at ${docsCoverage.cited} cited stor(y/ies).`)
  }
  const docsCoverageBaseline = readStoryCoverageBaseline(process.cwd())
  const docsCoverageRegression = citedRegression(docsCoverage, docsCoverageBaseline)
  const docsCoverageIssues = [
    ...docsCoverage.issues,
    ...(docsCoverageRegression === undefined ? [] : [docsCoverageRegression]),
  ]
  const docsCoverageErrors = docsCoverageIssues.filter((issue) => issue.severity === 'error').length
  const docsCoverageSuggestions = docsCoverageIssues.filter(
    (issue) => issue.severity === 'suggestion'
  ).length

  // ── Regression Split Census: one @regression test per spec file ──
  // Warnings (so `--strict` fails), against a DRAIN-ONLY baseline. See
  // `regression-split-census.ts`. `--refreeze-regression-split` only ever
  // shrinks the baseline, so it cannot launder a new split.
  if (args.includes('--refreeze-regression-split')) {
    // `?? {}`: with no baseline file the rule enforces bare, and a refreeze must
    // not resurrect one — an empty baseline grants nothing.
    const kept = refreezeSplitBaseline(
      runRegressionSplitCensus().censuses,
      readSplitBaseline() ?? {}
    )
    say(`Refroze the regression-split baseline: ${kept} file(s) left.`)
  }
  const regressionSplit = runRegressionSplitCensus()
  const regressionSplitWarnings = regressionSplit.findings.length
  // Generate markdown
  const markdown = generateMarkdown(state, docsCoverage)

  // Format with the repository formatter (bun fmt, ADR-049) and write output
  const formattedMarkdown = formatText(markdown, OUTPUT_FILE)
  await writeFile(OUTPUT_FILE, formattedMarkdown)

  // Migration: Delete old SPEC-STATE.md if it exists
  try {
    await access(OLD_OUTPUT_FILE)
    await unlink(OLD_OUTPUT_FILE)
    say(`Deleted old file: SPEC-STATE.md (migrated to SPEC-PROGRESS.md)`)
  } catch {
    // File doesn't exist, no migration needed
  }

  // Update README badges with the current AUTHORED ratio.
  //
  // `totalPassing` counts specs that exist and are not `.fixme()`; no test is
  // executed anywhere in this script. The badge is therefore labelled
  // "authored", not "specs"/"progress" — a shields.io badge reading
  // "progress 97%" beside a repo is read by strangers as a pass rate.
  //
  // README.md may carry no such badge: every replace below is then a no-op.
  //
  // Wrapped in try-catch so synthetic environments (e.g. test fixtures with
  // no README.md) can still complete and exit 0.
  const authoredPercent = Math.round((totalPassing / Math.max(totalTests, 1)) * 100)
  try {
    const readmeContent = await readFile(README_FILE, 'utf-8')

    // URL-encode the badge values. `authored-`, never `specs-`/`progress-`:
    // the number is an authoring ratio, and those labels read as a pass rate.
    const specsBadge = `authored-${authoredPercent}%25%20(${totalPassing}%2F${totalTests})-blue`
    const qualityBadge = `quality-${qualityScore}%25-brightgreen`
    const progressBadge = `authored-${authoredPercent}%25-blue`

    // Update badges using regex - handles multiple formats. Each pattern accepts
    // the legacy label as well as the current one, so a README still carrying a
    // `specs-`/`progress-` badge is REWRITTEN to the honest label rather than
    // left behind by a narrowed match.
    const updatedReadme = readmeContent
      // Handle HTML img tag format: <img src="https://img.shields.io/badge/authored-XX%25-blue"
      .replace(
        /<img src="https:\/\/img\.shields\.io\/badge\/(?:progress|authored)-\d+%25-blue"/,
        `<img src="https://img.shields.io/badge/${progressBadge}"`
      )
      // Handle markdown angle-bracket format: [![text](<url>)]
      .replace(
        /\[!\[Specs? (?:Progress|Authored)\]\(<https:\/\/img\.shields\.io\/badge\/(?:specs|authored)-[^>]+>\)\]/,
        `[![Specs Authored](<https://img.shields.io/badge/${specsBadge}>)]`
      )
      // Handle markdown regular format: [![text](url)]
      .replace(
        /\[!\[Specs? (?:Progress|Authored)\]\(https:\/\/img\.shields\.io\/badge\/(?:specs|authored)-[^)]+\)\]/,
        `[![Specs Authored](<https://img.shields.io/badge/${specsBadge}>)]`
      )
      .replace(
        /\[!\[Quality Score\]\(<https:\/\/img\.shields\.io\/badge\/quality-[^>]+>\)\]/,
        `[![Quality Score](https://img.shields.io/badge/${qualityBadge})]`
      )
      .replace(
        /\[!\[Quality Score\]\(https:\/\/img\.shields\.io\/badge\/quality-[^)]+\)\]/,
        `[![Quality Score](https://img.shields.io/badge/${qualityBadge})]`
      )
      // Migration: Update SPEC-STATE.md links to SPEC-PROGRESS.md
      .replace(/SPEC-STATE\.md/g, 'SPEC-PROGRESS.md')

    if (updatedReadme !== readmeContent) {
      const formattedReadme = formatText(updatedReadme, README_FILE)
      await writeFile(README_FILE, formattedReadme)
      say(`Updated: ${README_FILE}`)
    }
  } catch (error) {
    // README missing or unreadable — non-fatal in synthetic environments.
    if (error instanceof Error && 'code' in error && error.code !== 'ENOENT') {
      sayWarning(`README badge not updated — ${error.message}`)
    }
  }

  // ── Content Quality Checks (matches quality script visual flow) ──
  // Flow: section header → step checks → summary → final status
  const orphanedCount = orphanedSpecIds.length

  // ── Step 1: User Story Validation ──
  let storyValidationErrors = 0
  let storyValidationWarnings = 0
  let storyValidationSuggestions = 0
  let storyResult: Awaited<ReturnType<typeof runUserStoryValidation>> | null = null
  say('')
  withTag('progress')
  say('')

  if (!skipStories) {
    withTag('user-stories')
    say('Checking user stories…')

    const allSpecIds = new Set<string>()
    for (const file of analyzedFiles) {
      for (const test of file.tests) {
        if (test.id) allSpecIds.add(test.id)
      }
    }

    try {
      storyResult = await runUserStoryValidation(allSpecIds, specTitles, {
        skipSchema,
        strict: strictMode,
      })
    } catch (error) {
      // ENOENT (a fixture tree) is a warning; any other throw is an error, never a silent skip.
      const failure = classifyStoryValidationFailure(error)
      ;(failure.errors > 0 ? sayError : sayWarning)(failure.message)
      storyValidationErrors = failure.errors
      storyValidationWarnings = failure.warnings
    }

    if (storyResult === null) {
      // A failure was logged and counted above — nothing further for this section.
    } else if (storyResult.files.length === 0) {
      sayWarning('No user story files in docs/user-stories/ — nothing was validated.')
    } else {
      const errors = storyResult.issues.filter((i) => i.severity === 'error')
      const warnings = storyResult.issues.filter((i) => i.severity === 'warning')
      const suggestions = storyResult.issues.filter((i) => i.severity === 'suggestion')

      // All story warnings are story-only (Spec ID References removed — subsumed by US↔Spec Mapping)
      const storyOnlyWarnings = warnings
      const specRoutedWarnings: typeof warnings = []

      storyValidationErrors = errors.length
      storyValidationWarnings = warnings.length
      storyValidationSuggestions = suggestions.length

      if (errors.length > 0) {
        say(
          `User Stories failed (${errors.length} errors, ${storyOnlyWarnings.length} warnings, ${specRoutedWarnings.length} spec-routed)`
        )
        for (const issue of errors) {
          const loc = issue.line ? `:${issue.line}` : ''
          say(`   ${issue.file}${loc}: ${issue.message}`)
        }
        if (storyOnlyWarnings.length > 0) {
          for (const issue of storyOnlyWarnings.slice(0, 10)) {
            const loc = issue.line ? `:${issue.line}` : ''
            say(`   ${issue.file}${loc}: ${issue.message}`)
          }
          if (storyOnlyWarnings.length > 10) {
            say(`   … and ${storyOnlyWarnings.length - 10} more warnings`)
          }
        }
      } else if (storyOnlyWarnings.length > 0) {
        say(
          `User Stories passed with ${storyOnlyWarnings.length} warning(s) (${storyResult.files.length} files, ${storyResult.totalStories} stories)${specRoutedWarnings.length > 0 ? ` [${specRoutedWarnings.length} spec-related → Specs sector]` : ''}`
        )
        for (const issue of storyOnlyWarnings.slice(0, 10)) {
          const loc = issue.line ? `:${issue.line}` : ''
          say(`   ${issue.file}${loc}: ${issue.message}`)
        }
        if (storyOnlyWarnings.length > 10) {
          say(`   … and ${storyOnlyWarnings.length - 10} more warnings`)
        }
      } else if (specRoutedWarnings.length > 0) {
        say(
          `Passed — ${inflect(storyResult.files.length, 'file')}, ${inflect(storyResult.totalStories, 'story', 'stories')}, ${inflect(storyResult.totalACs, 'AC')} (${specRoutedWarnings.length} spec-related, routed to Specs)`
        )
      } else {
        say(
          `Passed — ${inflect(storyResult.files.length, 'file')}, ${inflect(storyResult.totalStories, 'story', 'stories')}, ${inflect(storyResult.totalACs, 'AC')}`
        )
      }

      // Suggestions are printed on every branch, including a clean pass. They
      // do not gate `--strict`, and they are not bucketed into SPEC-WARNINGS.md
      // (which carries errors and warnings only), so this is the ONE place a
      // story suggestion is visible — without it, demoting a message to
      // 'suggestion' would be indistinguishable from deleting it.
      if (suggestions.length > 0) {
        say(`   ${inflect(suggestions.length, 'suggestion')} — advice, does not gate --strict:`)
        for (const issue of suggestions.slice(0, 10)) {
          const loc = issue.line ? `:${issue.line}` : ''
          say(`   ${issue.file}${loc}: ${issue.message}`)
        }
        if (suggestions.length > 10) {
          say(`   … and ${suggestions.length - 10} more suggestions`)
        }
      }
    }
  } else {
    say('Skipped — --skip-stories.')
  }

  withTag('schema')
  // ── Step 1.5: Schema Structure ──
  let schemaStructureErrors = 0
  let schemaStructureWarnings = 0

  if (!skipSchema) {
    // Collect issues: structure issues come from storyResult (which includes coverage),
    // or from the early validation (structure-only, when stories were skipped)
    const schemaIssues: StoryValidationIssue[] =
      storyResult?.schemaStructureIssues ?? earlySchemaIssues
    const ss = earlySchemaStructure

    const schemaErrors = schemaIssues.filter((i) => i.severity === 'error')
    const schemaWarns = schemaIssues.filter((i) => i.severity === 'warning')
    const schemaInfos = schemaIssues.filter((i) => i.severity === 'info')
    schemaStructureErrors = schemaErrors.length
    schemaStructureWarnings = schemaWarns.length

    const deepCount = ss?.deepIssues.length ?? 0

    if (schemaErrors.length > 0) {
      sayError(
        `Failed — ${inflect(schemaErrors.length, 'error')}, ${inflect(schemaWarns.length, 'warning')}.`
      )
      for (const issue of schemaErrors) {
        say(`   ${issue.file}: ${issue.message}`)
      }
    } else if (schemaWarns.length > 0) {
      say(
        `Passed with warnings — ${ss?.appSchemaProperties.length ?? 0} properties, ${ss?.folders.length ?? 0} folders, ${inflect(schemaWarns.length, 'warning')}`
      )
      for (const issue of schemaWarns.slice(0, 10)) {
        say(`   ${issue.file}: ${issue.message}`)
      }
      if (schemaWarns.length > 10) {
        say(`   … and ${schemaWarns.length - 10} more warnings`)
      }
    } else {
      const infoSuffix = schemaInfos.length > 0 ? `, ${schemaInfos.length} info` : ''
      say(
        `Passed — ${ss?.appSchemaProperties.length ?? 0} properties, ${ss?.folders.length ?? 0} folders${infoSuffix}`
      )
    }

    // Show deep structure mismatches (info-level, always shown for visibility)
    if (deepCount > 0) {
      say(`   📐 ${deepCount} deep structure mismatches (object≠file or array≠folder):`)
      for (const di of (ss?.deepIssues ?? []).slice(0, 10)) {
        const typeLabel = di.expectedType === 'file' ? 'object→file' : 'array→folder'
        say(`      ${di.schemaPath}: expected ${typeLabel}, found ${di.actualType}`)
      }
      if (deepCount > 10) {
        say(`      … and ${deepCount - 10} more`)
      }
    }

    // Show name mirroring issues
    const nameIssues = ss?.nameMirroringIssues ?? []
    const orphanNames = nameIssues.filter((n) => n.kind === 'orphan')
    const missingNames = nameIssues.filter((n) => n.kind === 'missing')
    if (nameIssues.length > 0) {
      say(
        `   🔤 ${nameIssues.length} name mirroring issues (${orphanNames.length} orphans, ${missingNames.length} missing):`
      )
      for (const ni of nameIssues.slice(0, 10)) {
        const icon = ni.kind === 'orphan' ? '?' : '!'
        say(`      ${icon} ${ni.detail}`)
      }
      if (nameIssues.length > 10) {
        say(`      … and ${nameIssues.length - 10} more`)
      }
    }

    // Show variant coverage issues
    const variantIssues = ss?.variantCoverageIssues ?? []
    const unionCount = ss?.discriminatedUnions.length ?? 0
    if (variantIssues.length > 0) {
      say(`   🔀 ${variantIssues.length} missing variant spec files (${unionCount} unions found):`)
      for (const vi of variantIssues.slice(0, 10)) {
        say(`      ${vi.detail}`)
      }
      if (variantIssues.length > 10) {
        say(`      … and ${variantIssues.length - 10} more`)
      }
    } else if (unionCount > 0) {
      say(`All ${unionCount} discriminated unions have full variant spec coverage`)
    }

    // Show US↔Spec mapping validation
    const usMappingIssues = storyResult?.usSpecMappingIssues ?? []
    const usMappings = storyResult?.usSpecMappings ?? []
    if (usMappings.length > 0) {
      const missingFiles = usMappingIssues.filter((i) => i.kind === 'missing-spec-file')
      const orphanFiles = usMappingIssues.filter((i) => i.kind === 'orphan-spec-file')
      const namingIssues = usMappingIssues.filter(
        (i) =>
          i.kind === 'describe-missing-us-id' ||
          i.kind === 'test-missing-spec-id' ||
          i.kind === 'spec-id-not-in-ac' ||
          i.kind === 'ac-spec-id-not-in-file'
      )
      const mappedCount = usMappings.length - missingFiles.length

      say(
        `US↔Spec Migration: ${mappedCount}/${usMappings.length} US IDs mapped (${Math.round((mappedCount * 100) / usMappings.length)}%)`
      )

      if (usMappingIssues.length > 0) {
        say(
          `      ${usMappingIssues.length} issues (${missingFiles.length} missing files, ${orphanFiles.length} orphan files, ${namingIssues.length} naming)`
        )
        for (const mi of missingFiles.slice(0, 3)) {
          say(`      ${mi.detail}`)
        }
        if (missingFiles.length > 3) {
          say(`      … and ${missingFiles.length - 3} more missing files`)
        }
        for (const mi of orphanFiles.slice(0, 3)) {
          say(`      ? ${mi.detail}`)
        }
        if (orphanFiles.length > 3) {
          say(`      … and ${orphanFiles.length - 3} more orphan files`)
        }
        for (const mi of namingIssues.slice(0, 3)) {
          say(`      ~ ${mi.detail}`)
        }
        if (namingIssues.length > 3) {
          say(`      … and ${namingIssues.length - 3} more naming issues`)
        }
      }
    }
  } else {
    say('Skipped — --skip-schema.')
  }

  // ── Schema Drift Summary ──
  // Consolidate all schema-to-user-story drift into one visible section
  {
    const driftCategories: { label: string; items: string[] }[] = []

    // 1. YAML paths not in schema (from user story validation)
    const yamlPathIssues = (storyResult?.issues ?? []).filter(
      (i) => i.severity === 'warning' && i.message.includes('does not exist in AppSchema')
    )
    if (yamlPathIssues.length > 0) {
      driftCategories.push({
        label: 'YAML paths not in schema',
        items: yamlPathIssues.map((i) => `${i.file}: ${i.message}`),
      })
    }

    // 2. Schema files not linked to stories
    const unlinkIssues = (storyResult?.issues ?? []).filter(
      (i) => i.severity === 'warning' && i.message.includes('not linked to any user story')
    )
    if (unlinkIssues.length > 0) {
      driftCategories.push({
        label: 'Schema files not linked to stories',
        items: unlinkIssues.map((i) => i.message),
      })
    }

    // 3a. Undocumented schema paths (zero coverage — error)
    const zeroCoverageIssues = (storyResult?.schemaStructureIssues ?? earlySchemaIssues).filter(
      (i) =>
        i.severity === 'error' &&
        (i.message.includes('has no user story coverage') ||
          i.message.includes('not documented in any user story'))
    )
    if (zeroCoverageIssues.length > 0) {
      driftCategories.push({
        label: 'Undocumented schema paths (no coverage)',
        items: zeroCoverageIssues.map((i) => i.message),
      })
    }

    // 3b. Partially documented schema paths (partial coverage — warning)
    const partialCoverageIssues = (storyResult?.schemaStructureIssues ?? earlySchemaIssues).filter(
      (i) => i.severity === 'warning' && i.message.includes('has partial coverage')
    )
    if (partialCoverageIssues.length > 0) {
      driftCategories.push({
        label: 'Partially documented schema paths',
        items: partialCoverageIssues.map((i) => i.message),
      })
    }

    // 4. Structure mismatches (deep, name mirroring, variant)
    const structureDrift = (storyResult?.schemaStructureIssues ?? earlySchemaIssues).filter(
      (i) =>
        i.severity === 'warning' &&
        (i.message.startsWith('Deep structure') ||
          i.message.startsWith('Name mirroring') ||
          i.message.startsWith('Variant coverage'))
    )
    if (structureDrift.length > 0) {
      driftCategories.push({
        label: 'Structure mismatches',
        items: structureDrift.map((i) => i.message),
      })
    }

    if (driftCategories.length > 0) {
      const totalDrift = driftCategories.reduce((sum, c) => sum + c.items.length, 0)
      say('')
      say(
        `Schema Drift Summary: ${totalDrift} issue(s) across ${driftCategories.length} categories`
      )
      for (const cat of driftCategories) {
        say(`   ${cat.label} (${cat.items.length}):`)
        for (const item of cat.items.slice(0, 5)) {
          say(`      ${item}`)
        }
        if (cat.items.length > 5) {
          say(`      … and ${cat.items.length - 5} more`)
        }
      }
    }
  }

  withTag('spec-tests')
  // ── Step 2: Spec Tests ──
  const specErrors = errorsWithDuplicates
  const specWarnings = warningsWithDuplicates

  if (specErrors > 0) {
    sayError(`Failed — ${inflect(specErrors, 'error')}, ${inflect(specWarnings, 'warning')}.`)
    // Show up to 10 errors
    const allErrors = analyzedFiles.flatMap((f) =>
      f.issues.filter((i) => i.type === 'error').map((i) => ({ file: f.relativePath, ...i }))
    )
    for (const issue of allErrors.slice(0, 10)) {
      const loc = issue.line ? `:${issue.line}` : ''
      say(`   ${issue.file}${loc}: ${issue.message}`)
    }
    if (allErrors.length > 10) {
      say(`   … and ${allErrors.length - 10} more errors`)
    }
  } else {
    say(`Passed — ${inflect(totalTests, 'test')}, ${qualityScore}% quality`)
  }

  // ── Step 2.6: Anti-enumeration ──
  // Flag authenticated tests that assert HTTP 403. Per CLAUDE.md rule S1, these
  // should assert 404 instead to prevent resource enumeration.
  withTag('anti-enumeration')
  let antiEnumerationIssues: readonly AntiEnumerationIssue[] = []
  if (!skipAntiEnumeration) {
    antiEnumerationIssues = await checkAntiEnumeration(specFiles)
    if (antiEnumerationIssues.length > 0) {
      say(`Failed — ${inflect(antiEnumerationIssues.length, 'authenticated 403 assertion')}.`)
      for (const issue of antiEnumerationIssues.slice(0, 10)) {
        say(`   ${issue.file}:${issue.line}: ${issue.message}`)
      }
      if (antiEnumerationIssues.length > 10) {
        say(`   … and ${antiEnumerationIssues.length - 10} more`)
      }
    } else {
      say('Passed — no authenticated 403 assertions')
    }
  } else {
    say('Skipped — --skip-anti-enumeration.')
  }

  // ── Step 2.5: Regression-step placeholders ──
  // Flag `expect(true).toBe(true)` inside @regression tests that lack a
  // `// REGRESSION-SKIP-REASON: <text>` marker on the immediately preceding line.
  // Lands as WARNING (not error). Phase B of the audit remediation flips this
  // to ERROR once every current placeholder has been justified.
  withTag('regression-placeholders')
  let regressionPlaceholderIssues: readonly RegressionPlaceholderIssue[] = []
  if (!skipRegressionPlaceholders) {
    regressionPlaceholderIssues = await checkRegressionPlaceholders(specFiles)
    if (regressionPlaceholderIssues.length > 0) {
      say(
        `Failed — ${inflect(regressionPlaceholderIssues.length, 'unmarked empty @regression step')}.`
      )
      for (const issue of regressionPlaceholderIssues.slice(0, 10)) {
        say(`   ${issue.file}:${issue.line}: ${issue.message}`)
      }
      if (regressionPlaceholderIssues.length > 10) {
        say(`   … and ${regressionPlaceholderIssues.length - 10} more`)
      }
    } else {
      say('Passed — every empty step is justified')
    }
  } else {
    say('Skipped — --skip-regression-placeholders.')
  }

  withTag('implementation')
  // ── Step 3: Implementation velocity ──
  if (tddAutomation.totalFixed > 0 || totalFixme > 0) {
    say(
      `Passed — ${inflect(totalFixme, 'fixme')} remaining, ${tddAutomation.totalFixed} fixed in the last 30 days`
    )
  } else {
    say('Passed — no remaining fixme')
  }

  say('')
  say(`Docs coverage: ${formatStoryCoverageCensus(docsCoverage, docsCoverageBaseline)}`)
  for (const issue of docsCoverageIssues) {
    say(`  [${issue.severity}] ${issue.code}: ${issue.message}`)
  }
  say(`Regression split census: ${regressionSplit.census}`)
  for (const f of regressionSplit.findings.slice(0, 25)) {
    say(`  [warning] ${f.kind}: ${f.file}${f.line > 0 ? `:${f.line}` : ''} — ${f.message}`)
  }
  if (regressionSplit.findings.length > 25) {
    say(`  … and ${regressionSplit.findings.length - 25} more`)
  }

  // ── Determine pass/fail before choosing output mode ──
  const regressionPlaceholderWarnings = regressionPlaceholderIssues.length
  // Anti-enumeration is an error: counted in totalErrors so --strict and
  // bun run check:all fail-fast on any new S1 violation.
  const antiEnumerationErrors = antiEnumerationIssues.length
  const totalErrors =
    errorsWithDuplicates +
    storyValidationErrors +
    schemaStructureErrors +
    antiEnumerationErrors +
    docsCoverageErrors
  const totalWarnings =
    warningsWithDuplicates +
    storyValidationWarnings +
    orphanedCount +
    schemaStructureWarnings +
    regressionPlaceholderWarnings +
    regressionSplitWarnings
  // Suggestions come from two independent producers — spec files and user
  // stories — and are summed so the tally printed under `--strict` states the
  // real total rather than one producer's share of it.
  const totalSuggestions =
    suggestionsWithDuplicates + storyValidationSuggestions + docsCoverageSuggestions
  const hasErrors = totalErrors > 0
  const hasWarnings = totalWarnings > 0
  const hasIssues = hasErrors || hasWarnings

  if (hasIssues) {
    // ── Issue detail mode: categorized by sector and type ──
    // This output is made for an agent to parse and fix issues
    const icon = hasErrors ? '❌' : '⚠️'
    say('')
    say(`${icon} Content Quality: ${totalErrors} error(s), ${totalWarnings} warning(s)`)

    // ── Classify story issues into types ──
    type IssueEntry = {
      readonly severity: string
      readonly text: string
    }

    function classifyStoryIssue(issue: StoryValidationIssue): string {
      const msg = issue.message
      if (msg.includes('does not exist in AppSchema') || msg.includes('looks like a typo'))
        return 'Schema Coherence'
      if (msg.includes('not linked to any user story')) return 'Schema Linking'
      if (msg.includes('does not match') && msg.includes('JSON block')) return 'Schema Coherence'
      if (msg.includes('Feature area') || msg.includes('Quick Links')) return 'README Index'
      if (msg.includes('marked') && msg.includes('but already has')) return 'FEATURES.md Status'
      if (msg.includes('not listed in FEATURES.md')) return 'FEATURES.md Status'
      if (msg.includes('FEATURES.md references') && msg.includes('no matching user story'))
        return 'FEATURES.md Status'
      if (msg.includes('marked "Covered"') && msg.includes('no spec IDs'))
        return 'FEATURES.md Status'
      if (
        msg.includes('Missing H1') ||
        msg.includes('Missing Feature Area') ||
        msg.includes('No user story sections') ||
        msg.includes('Missing "**As a**"') ||
        msg.includes('Missing "**I want to**"') ||
        msg.includes('Missing "**so that**"') ||
        msg.includes('Missing ### Acceptance') ||
        msg.includes('Missing ### Implementation') ||
        msg.includes('AC table header') ||
        msg.includes('US ID') ||
        msg.includes('Duplicate user story ID') ||
        msg.includes('Duplicate Spec ID')
      )
        return 'Story Structure'
      if (msg.includes('Schema path does not exist')) return 'Schema Path'
      if (msg.startsWith('API schema convention')) return 'API Schema Convention'
      if (
        msg.includes('API route domain') ||
        msg.includes('API schema directory') ||
        msg.includes('API schema file') ||
        msg.includes('API route sub-resource')
      )
        return 'API Schema Structure'
      // E2E Spec Path category removed — subsumed by US↔Spec Mapping
      return 'Other'
    }

    function classifySchemaIssue(issue: StoryValidationIssue): string {
      const msg = issue.message
      if (msg.startsWith('Deep structure')) return 'Deep Structure'
      if (msg.startsWith('Name mirroring')) return 'Name Mirroring'
      if (msg.startsWith('Variant coverage')) return 'Variant Coverage'
      if (msg.startsWith('US↔Spec')) return 'US↔Spec Mapping'
      if (msg.includes('not documented in any user story')) return 'Property Coverage'
      if (msg.includes('has no user story coverage')) return 'Property Coverage'
      if (msg.includes('has partial coverage')) return 'Property Coverage'
      if (msg.includes('no matching folder') || msg.includes('missing index.ts'))
        return 'Folder Structure'
      if (msg.includes('orphan') || msg.includes('does not correspond')) return 'Folder Structure'
      return 'Other'
    }

    // Display bucket per issue code, derived from the single registry rather
    // than restated here: a code missing from a hand-maintained copy would
    // bucket into 'Other'.
    const specCodeLabels: Record<string, string> = Object.fromEntries(
      Object.entries(SPEC_ISSUE_REGISTRY).map(([code, entry]) => [code, entry.label])
    )

    function formatIssue(
      severity: string,
      file: string,
      line: number | undefined,
      message: string
    ): string {
      const sev = severity === 'error' ? 'ERROR' : 'WARN'
      const loc = line ? `:${line}` : ''
      return `[${sev}] ${file}${loc}: ${message}`
    }

    function printTypeBuckets(
      sectorLabel: string,
      buckets: Map<string, IssueEntry[]>,
      maxPerType: number = 5
    ) {
      const total = [...buckets.values()].reduce((sum, items) => sum + items.length, 0)
      if (total === 0) return

      const errorCount = [...buckets.values()].flat().filter((i) => i.severity === 'error').length
      const warnCount = total - errorCount
      const parts: string[] = []
      if (errorCount > 0) parts.push(`${errorCount} error(s)`)
      if (warnCount > 0) parts.push(`${warnCount} warning(s)`)

      say('')
      say(`  ${sectorLabel}: ${parts.join(', ')}`)

      // Sort types by count descending
      const sorted = [...buckets.entries()].sort((a, b) => b[1].length - a[1].length)

      for (const [type, items] of sorted) {
        say(`    ${type} (${items.length}):`)
        for (const item of items.slice(0, maxPerType)) {
          say(`      ${item.text}`)
        }
        if (items.length > maxPerType) {
          say(`      … and ${items.length - maxPerType} more`)
        }
      }
    }

    // Sectors are organized by WHAT NEEDS TO BE FIXED, not where the issue is detected.
    // Spec-related issues from any source (stories, schema) are routed to the Specs sector.

    const specBuckets = new Map<string, IssueEntry[]>()
    const storyBuckets = new Map<string, IssueEntry[]>()
    const schemaBuckets = new Map<string, IssueEntry[]>()

    function addToBucket(buckets: Map<string, IssueEntry[]>, type: string, entry: IssueEntry) {
      const bucket = buckets.get(type) ?? []
      bucket.push(entry)
      buckets.set(type, bucket)
    }

    // Types that belong in Specs sector regardless of source
    const specTypes = new Set(['US↔Spec Mapping', 'Variant Coverage'])

    // Types that belong in Models / Schema sector regardless of source
    const schemaTypes = new Set(['Schema Path', 'API Schema Convention', 'API Schema Structure'])

    // ── Collect spec test file issues (always Specs sector) ──
    // Surface any code that has no registry entry BEFORE bucketing, so a
    // forgotten registration is visible rather than absorbed into 'Other'.
    warnUnregisteredCodes(analyzedFiles.flatMap((f) => f.issues))
    for (const f of analyzedFiles) {
      for (const issue of f.issues) {
        if (issue.type !== 'error' && issue.type !== 'warning') continue
        const type = specCodeLabels[issue.code] ?? 'Other'
        addToBucket(specBuckets, type, {
          severity: issue.type,
          text: formatIssue(issue.type, f.relativePath, issue.line, issue.message),
        })
      }
    }

    // ── Anti-enumeration violations → Specs sector ──
    for (const issue of antiEnumerationIssues) {
      addToBucket(specBuckets, 'Anti-Enumeration (S1)', {
        severity: issue.severity,
        text: formatIssue(issue.severity, issue.file, issue.line, issue.message),
      })
    }

    // ── Regression-step placeholders → Specs sector ──
    for (const issue of regressionPlaceholderIssues) {
      addToBucket(specBuckets, 'Regression Placeholders', {
        severity: issue.severity,
        text: formatIssue(issue.severity, issue.file, issue.line, issue.message),
      })
    }

    // ── Collect user story issues → route to Specs, Schema, or User Stories ──
    if (!skipStories) {
      for (const issue of storyResult?.issues ?? []) {
        if (issue.severity !== 'error' && issue.severity !== 'warning') continue
        const type = classifyStoryIssue(issue)
        const entry: IssueEntry = {
          severity: issue.severity,
          text: formatIssue(issue.severity, issue.file, issue.line, issue.message),
        }
        if (specTypes.has(type)) {
          addToBucket(specBuckets, type, entry)
        } else if (schemaTypes.has(type)) {
          addToBucket(schemaBuckets, type, entry)
        } else {
          addToBucket(storyBuckets, type, entry)
        }
      }
    }

    // ── Orphaned spec IDs → Specs sector (fix is in spec files) ──
    if (orphanedCount > 0) {
      const orphanEntries: IssueEntry[] = orphanedSpecIds.map((o) => ({
        severity: 'warning',
        text: `[WARN] ${o.file}:${o.line}: Spec ID "${o.specId}" not linked to any user story`,
      }))
      specBuckets.set('Orphaned Spec IDs', orphanEntries)
    }

    // ── Collect schema structure issues → route to Specs or Models/Schema ──
    const schemaIssuesAll = storyResult?.schemaStructureIssues ?? earlySchemaIssues
    for (const issue of schemaIssuesAll) {
      if (issue.severity !== 'error' && issue.severity !== 'warning') continue
      const type = classifySchemaIssue(issue)
      const entry: IssueEntry = {
        severity: issue.severity,
        text: formatIssue(issue.severity, issue.file, issue.line, issue.message),
      }
      if (specTypes.has(type)) {
        addToBucket(specBuckets, type, entry)
      } else {
        addToBucket(schemaBuckets, type, entry)
      }
    }

    // ── Print all sectors (truncated for console) ──
    printTypeBuckets('Specs', specBuckets)
    printTypeBuckets('User Stories', storyBuckets)
    printTypeBuckets('Models / Schema', schemaBuckets)

    // ── Generate SPEC-WARNINGS.md (full untruncated output for AI agents) ──
    function generateWarningsMarkdown(
      sectors: { label: string; buckets: Map<string, IssueEntry[]> }[]
    ): string {
      const lines: string[] = []
      lines.push('# Content Quality Warnings')
      lines.push('')
      // No timestamp. The sentence already says the file is regenerated every run,
      // and a clock would make the file differ on every run of an unchanged tree.
      lines.push(
        '> Generated by `bun run progress`. Regenerated on every run — do not edit manually.'
      )
      lines.push('')
      lines.push('## Summary')
      lines.push('')
      lines.push('| Sector | Errors | Warnings | Total |')
      lines.push('| ------ | ------ | -------- | ----- |')

      let grandErrors = 0
      let grandWarnings = 0
      for (const { label, buckets } of sectors) {
        const all = [...buckets.values()].flat()
        const errors = all.filter((i) => i.severity === 'error').length
        const warns = all.length - errors
        grandErrors += errors
        grandWarnings += warns
        if (all.length > 0) {
          lines.push(`| ${label} | ${errors} | ${warns} | ${all.length} |`)
        }
      }
      lines.push(
        `| **Total** | **${grandErrors}** | **${grandWarnings}** | **${grandErrors + grandWarnings}** |`
      )
      lines.push('')

      // Type breakdown per sector
      for (const { label, buckets } of sectors) {
        const all = [...buckets.values()].flat()
        if (all.length === 0) continue

        lines.push(`## ${label}`)
        lines.push('')

        // Sort types by count descending
        const sorted = [...buckets.entries()].sort((a, b) => b[1].length - a[1].length)

        for (const [type, items] of sorted) {
          const errors = items.filter((i) => i.severity === 'error').length
          const warns = items.length - errors
          const parts: string[] = []
          if (errors > 0) parts.push(`${errors} error(s)`)
          if (warns > 0) parts.push(`${warns} warning(s)`)

          lines.push(`### ${type} (${parts.join(', ')})`)
          lines.push('')

          for (const item of items) {
            lines.push(`- ${item.text}`)
          }
          lines.push('')
        }
      }

      return lines.join('\n')
    }

    const warningsMd = generateWarningsMarkdown([
      { label: 'Specs', buckets: specBuckets },
      { label: 'User Stories', buckets: storyBuckets },
      { label: 'Models / Schema', buckets: schemaBuckets },
    ])
    const formattedWarnings = formatText(warningsMd, WARNINGS_FILE)
    await writeFile(WARNINGS_FILE, formattedWarnings)

    progressLocators = [
      relative(process.cwd(), OUTPUT_FILE),
      relative(process.cwd(), WARNINGS_FILE),
    ]
  } else {
    // ── Success mode: the close is a BANNER, not more journal ──
    //
    // Same shape as `bun run quality`'s: the `Sovrium <tool> v<version>`
    // identity header, one block per subject, and `→` locators for what the run
    // produced. Collected first and rendered once, because a banner is written
    // atomically — a concurrent emitter must not land a line inside it.
    const summaryBlocks: CliLine[][] = []

    const storyRows: CliLine[] = [{ text: 'User Stories' }]
    if (userStoryMetrics && userStoryMetrics.totalStories > 0) {
      const notSpecCount = userStoryMetrics.storiesToSpecify.length
      const fixmeCount = userStoryMetrics.storiesSpecifiedNotImplemented.length
      const passingCount = userStoryMetrics.storiesSpecifiedAndImplemented.length

      storyRows.push({ text: `Total: ${userStoryMetrics.totalStories}` })
      if (passingCount > 0) {
        storyRows.push({
          text: `Specified (authored): ${passingCount} (${userStoryMetrics.storiesSpecifiedAndImplementedPercent}%)`,
        })
      }
      if (fixmeCount > 0) {
        storyRows.push({
          text: `Specified (fixme): ${fixmeCount} (${userStoryMetrics.storiesSpecifiedNotImplementedPercent}%)`,
        })
      }
      if (notSpecCount > 0) {
        storyRows.push({
          text: `Not specified: ${notSpecCount} (${userStoryMetrics.storiesToSpecifyPercent}%)`,
        })
      }
    } else {
      storyRows.push({ text: 'No user stories found' })
    }
    summaryBlocks.push(storyRows)

    // No bar (T20). The ratio it drew was `totalPassing / totalTests`, which is
    // the `Authored` row's own number — so it goes ON that row as a plain fact
    // rather than above it as a second rendering of the same quantity. The
    // percentage is measured from this run, which is the one case T30 admits.
    const authoredPercent2 = Math.round((totalPassing / Math.max(totalTests, 1)) * 100)
    const specRows: CliLine[] = [
      { text: 'Spec Tests' },
      { text: `@spec: ${totalSpecs}` },
      { text: `@regression: ${totalRegressions}` },
      { text: `Authored: ${totalPassing} of ${totalTests} (${authoredPercent2}%)` },
    ]
    if (totalFixme > 0) specRows.push({ text: `Fixme: ${totalFixme}` })
    if (orphanedCount > 0) specRows.push({ text: `Orphaned IDs: ${orphanedCount}` })
    specRows.push({ text: `Quality Score: ${qualityScore}%` })
    summaryBlocks.push(specRows)

    if (tddAutomation.totalFixed > 0 || totalFixme > 0) {
      const tddRows: CliLine[] = [
        { text: 'TDD Pipeline' },
        {
          text: `Fixed (30d): ${tddAutomation.totalFixed} (pipeline: ${tddAutomation.fixedByPipeline}, manual: ${tddAutomation.fixedManually})`,
        },
        { text: `Last 24h: ${tddAutomation.fixedLast24h}` },
        { text: `Last 7d: ${tddAutomation.fixedLast7d}` },
        { text: `Avg/day: ${tddAutomation.avgFixesPerDay}` },
        { text: `Remaining: ${totalFixme}` },
      ]
      summaryBlocks.push(tddRows)
    }

    progressSummary = summaryBlocks

    // Clean up stale warnings file when no issues
    try {
      await access(WARNINGS_FILE)
      await unlink(WARNINGS_FILE)
    } catch {
      // File doesn't exist, nothing to clean
    }

    progressLocators = [relative(process.cwd(), OUTPUT_FILE)]
  }

  // Show fixme tests for prioritization
  if (showFixmeOnly) {
    say('')
    say('FIXME TESTS (next to implement):')
    say('')
    for (const file of analyzedFiles) {
      const fixmeTests = file.tests.filter((t) => t.isFixme)
      if (fixmeTests.length > 0) {
        say(`  ${file.relativePath}`)
        for (const test of fixmeTests) {
          say(`    ${test.id || 'NO-ID'}: ${test.name.substring(0, 60)}…`)
        }
        say('')
      }
    }
  }

  // Verify progress against GitHub PRs/issues and commits
  if (verifyProgress) {
    say('')
    say('GitHub Verification')
    say('')

    // Collect fixme and passing spec IDs from analyzed files
    const verifyFixmeIds = new Set<string>()
    const verifyPassingIds = new Set<string>()

    for (const file of analyzedFiles) {
      for (const test of file.tests) {
        if (test.id) {
          if (test.isFixme) {
            verifyFixmeIds.add(test.id)
          } else {
            verifyPassingIds.add(test.id)
          }
        }
      }
    }

    say(`Fixme spec IDs:   ${verifyFixmeIds.size}`)
    say(`Authored spec IDs: ${verifyPassingIds.size}`)
    say('')
    say('Fetching GitHub references…')

    const verification = await verifyProgressFromGitHub(verifyFixmeIds, verifyPassingIds)

    const prRefs = verification.allReferences.filter((r) => r.type === 'pr')
    const issueRefs = verification.allReferences.filter((r) => r.type === 'issue')
    const commitRefs = verification.allReferences.filter((r) => r.type === 'commit')

    const uniqueSpecIdsFromPRs = new Set(prRefs.map((r) => r.specId))
    const uniqueSpecIdsFromIssues = new Set(issueRefs.map((r) => r.specId))
    const uniqueSpecIdsFromCommits = new Set(commitRefs.map((r) => r.specId))

    say('')
    say(`Merged PRs         ${prRefs.length} (${uniqueSpecIdsFromPRs.size} unique)`)
    say(`Closed Issues      ${issueRefs.length} (${uniqueSpecIdsFromIssues.size} unique)`)
    say(`Commits            ${commitRefs.length} (${uniqueSpecIdsFromCommits.size} unique)`)
    say(`Total Tracked      ${verification.fixedSpecIds.size} unique spec IDs`)

    if (verification.discrepancies.length > 0) {
      say('')
      say(`Discrepancies (${verification.discrepancies.length}):`)
      say('')
      for (const disc of verification.discrepancies) {
        say(`  ${disc.specId} (${disc.status})`)
        say(`    ${disc.suggestion}`)
        for (const ref of disc.references.slice(0, 3)) {
          switch (ref.type) {
            case 'pr':
              say(`    PR #${ref.number}: ${ref.title.substring(0, 60)}`)
              break
            case 'issue':
              say(`    Issue #${ref.number}: ${ref.title.substring(0, 60)}`)
              break
            case 'commit':
              say(`    Commit ${ref.hash}: ${ref.title.substring(0, 60)}`)
              break
          }
        }
        if (disc.references.length > 3) {
          say(`    … and ${disc.references.length - 3} more`)
        }
        say('')
      }
      say('Action: Remove .fixme() from these tests or investigate failures')
    } else {
      say('')
      say('No discrepancies found')
    }

    const recentPRs = prRefs.slice(0, 10)
    if (recentPRs.length > 0) {
      say('')
      say('Recent merged PRs:')
      for (const pr of recentPRs) {
        const dateStr = new Date(pr.date).toISOString().substring(0, 16).replace('T', ' ')
        say(`  #${pr.number} ${dateStr} ${pr.specId}`)
      }
    }
  }

  // Final status — only errors block (warnings are non-blocking)
  if (hasErrors) {
    // RED closes with a statement, not a banner — T8's glyph set carries no
    // failure mark, so a grouped-`✓` block cannot express one (T3, T21).
    sayError(
      `Content quality failed — ${inflect(totalErrors, 'error')}, ${inflect(totalWarnings, 'warning')}.`
    )
    if (noError) say('Continuing without exit code 1 — --no-error.')
  } else {
    // GREEN closes with the same banner `bun run quality` uses: identity
    // header, the degradations regrouped so they cannot have scrolled away
    // (T38), the collected blocks, then what the run produced (T9, T10).
    toolBanner('progress', [
      ...(hasWarnings
        ? [[{ glyph: 'warn' as const, text: `Passed with ${inflect(totalWarnings, 'warning')}` }]]
        : []),
      ...progressSummary,
      progressLocators.map((path) => ({ glyph: 'at' as const, text: path })),
    ])
  }

  // Strict mode: also fail on warnings. Suggestions are COUNTED and PRINTED
  // but deliberately do not gate — `bun run check:all` enforces a zero-ERROR,
  // zero-WARNING content-quality bar, not a zero-suggestion one.
  //
  // A suggestion is by construction advice that may not be actionable in this
  // tree: a NON_SEQUENTIAL_IDS finding often reports a gap that exists because
  // the IDs of one family are shared across sibling spec files by design — a
  // shape the check's own message calls "expected". An advisory that cannot be
  // drained cannot gate a finish-line flag: `check:all` would be unreachable
  // rather than strict.
  //
  // Precedent: an earlier change narrowed this same sum from the other side, by
  // suppressing an AC_HIGH_CAP advisory once it proved un-actionable for the
  // file shape it fired on. It had to SUPPRESS rather than soften
  // precisely because suggestions still gated here; with this change, demoting
  // a message to 'suggestion' is finally a real way to say "advice, not a gate".
  if (strictMode && !noError && !hasErrors) {
    say(
      `   Strict mode: ${totalWarnings} warning(s) — ${totalSuggestions} suggestion(s), which do not gate`
    )
  }
  const exitCode = progressExitCode({ totalErrors, totalWarnings, strict: strictMode, noError })
  if (exitCode !== 0) process.exit(exitCode)
}

// Run the validator only when executed directly (`bun run scripts/progress/check-progress.ts`).
// When imported (e.g. by the co-located unit test), `import.meta.main` is false,
// so the file can expose pure helpers without triggering a full analysis run.
if (import.meta.main) {
  main().catch((error) => {
    printStderr(
      `check-progress could not complete — no report was written.\n${
        error instanceof Error ? (error.stack ?? error.message) : String(error)
      }`
    )
    process.exit(1)
  })
}

// Exported for unit testing only — see scripts/progress/check-progress.test.ts.
export { SPEC_ID_PATTERN, isRegressionSpecId, plannedFeatureHasOwnedSpecs }
