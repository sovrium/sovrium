/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Spec Mapping Coverage — every shipped `src/` file either selects a spec or is
 * declared core. ENFORCING, no ignore list, no baseline.
 *
 * The defect it closes: the Smart E2E rule table answers only for the paths it
 * names, and a file it does not name contributes NOTHING to the selection — no
 * error, no warning, and `bun run quality` prints a green Smart E2E that ran
 * nothing for it. A list of directories that select nothing would make that
 * visible and keep it open.
 *
 * Every runtime file under `src/` is classified by `classifyFile`
 * (`scripts/lib/e2e-selection.ts`) — the SAME function both selection callers
 * use, so this gate and the selection cannot disagree. A file whose class is
 * `unmapped` is a finding. The fix is one of two, and both are deliberate:
 *
 *   - a rule in `scripts/lib/effect/spec-mapping-service.ts` naming the spec
 *     tier that really exercises it, or
 *   - an entry in `CORE_PATHS` (with its reason) when the file is cross-cutting
 *     and its honest scope is the whole suite — CI then runs everything for it
 *     and Smart E2E warns locally.
 *
 * It also fails a `CORE_PATHS` or `HARNESS_PATHS` entry that matches no file:
 * a declaration over the empty set reads as protection and is none.
 *
 * Skip flag: `--skip-spec-mapping-coverage`.
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { canaryCensus, runCanaries, type Canary } from '../lib/drift/canaries'
import { assertFloors, censusLine } from '../lib/drift/floors'
import { REPO_ROOT } from '../lib/drift/walk'
import {
  CORE_PATHS,
  NARROWER_THAN_CORE,
  HARNESS_PATHS,
  classifyFile,
  declaredPathOf,
  listRuntimeSource,
  listSpecCorpus,
  type DeclaredPath,
} from '../lib/e2e-selection'
import type { DriftOutcome } from '../lib/drift-types'

const CHECK = 'check-spec-mapping-coverage'
const TAG = 'spec-mapping-coverage'

/** Floors on populations that GROW: the shipped tree and the spec corpus. */
const MIN_RUNTIME_FILES = 2500
const MIN_SPEC_FILES = 900

/** A finding: an unmapped file, or a declared path matching nothing. */
export interface CoverageFinding {
  readonly kind: 'unmapped' | 'dead-declaration'
  readonly path: string
  readonly detail: string
}

/** Pure: findings for a runtime tree against a corpus. @public */
export const findCoverageGaps = (
  runtimeFiles: readonly string[],
  corpus: readonly string[],
  pathExists: (path: string) => boolean
): readonly CoverageFinding[] => {
  const unmapped: CoverageFinding[] = runtimeFiles
    .map((file) => classifyFile(file, corpus))
    .filter((c) => c.cls === 'unmapped')
    .map((c) => ({ kind: 'unmapped', path: c.file, detail: c.reason }))

  const deadCore = [...CORE_PATHS, ...NARROWER_THAN_CORE].filter(
    (entry) => !runtimeFiles.some((file) => declaredPathOf(file, [entry]) !== undefined)
  )
  const deadHarness = HARNESS_PATHS.filter((entry) => !pathExists(entry.prefix))
  const dead: CoverageFinding[] = [...deadCore, ...deadHarness].map((entry: DeclaredPath) => ({
    kind: 'dead-declaration',
    path: entry.prefix,
    detail: `declared (${entry.reason}) but matches no file`,
  }))
  return [...unmapped, ...dead]
}

/** Group unmapped files by directory, for a report a human can act on. */
const formatReport = (findings: readonly CoverageFinding[]): string => {
  const byDir = new Map<string, string[]>()
  for (const f of findings.filter((x) => x.kind === 'unmapped')) {
    const dir = f.path.slice(0, f.path.lastIndexOf('/'))
    byDir.set(dir, [...(byDir.get(dir) ?? []), f.path.slice(dir.length + 1)])
  }
  const lines: string[] = []
  if (byDir.size > 0) {
    lines.push(
      `${findings.filter((x) => x.kind === 'unmapped').length} runtime file(s) in ${byDir.size} director(y/ies) select NO spec and are not declared core:`
    )
    for (const [dir, names] of [...byDir].sort()) {
      lines.push(
        `  ${dir}/  (${names.length}): ${names.slice(0, 6).join(', ')}${names.length > 6 ? ', …' : ''}`
      )
    }
    lines.push(
      'Fix: add a rule naming the spec tier that exercises them in scripts/lib/effect/spec-mapping-service.ts,',
      'or declare the directory in CORE_PATHS (scripts/lib/e2e-selection.ts) with its reason.'
    )
  }
  for (const f of findings.filter((x) => x.kind === 'dead-declaration')) {
    lines.push(`dead declaration: ${f.path} — ${f.detail}; delete the entry`)
  }
  return lines.join('\n')
}

const CANARIES: readonly Canary<string>[] = [
  {
    name: 'a file in a brand-new src directory',
    input: 'src/infrastructure/zz-canary-area/thing.ts',
    expect: 'flag',
    why: 'a new directory no rule names is no longer reported, so the gate fails OPEN on exactly the case it exists for.',
  },
  {
    name: 'a non-TypeScript runtime file outside every rule',
    input: 'src/library/zz-canary/payload.json',
    expect: 'flag',
    why: 'non-.ts runtime files are no longer classified, so a shipped asset can change with no E2E.',
  },
  {
    name: 'a core file',
    input: 'src/infrastructure/database/zz-canary.ts',
    expect: 'silent',
    why: 'CORE_PATHS stopped being consulted, so every core file would read as unmapped.',
  },
  {
    name: 'a mapped SSR file',
    input: 'src/presentation/render/zz-canary.ts',
    expect: 'silent',
    why: 'the rule table stopped being consulted, so the gate would fail on the whole tree.',
  },
  {
    name: 'a unit test',
    input: 'src/infrastructure/zz-canary-area/thing.test.ts',
    expect: 'silent',
    why: 'tests are not runtime source; flagging them would make the gate unreachable.',
  },
]

export function runSpecMappingCoverage(): DriftOutcome {
  const corpus = listSpecCorpus()
  runCanaries(CHECK, CANARIES, (file) => classifyFile(file, corpus).cls === 'unmapped')

  const runtime = listRuntimeSource()
  assertFloors([
    {
      check: CHECK,
      name: 'runtime file(s) walked from src/',
      actual: runtime.length,
      min: MIN_RUNTIME_FILES,
      why: 'The src/ walk is broken — zero unmapped files over an empty tree reads as full coverage.',
    },
    {
      check: CHECK,
      name: 'spec file(s) in the corpus',
      actual: corpus.length,
      min: MIN_SPEC_FILES,
      why: 'An empty corpus would make every file unmapped, or make the mapping select nothing at all.',
    },
  ])

  const findings = findCoverageGaps(runtime, corpus, (p) => existsSync(join(REPO_ROOT, p)))
  const classes = new Map<string, number>()
  for (const file of runtime) {
    const { cls } = classifyFile(file, corpus)
    classes.set(cls, (classes.get(cls) ?? 0) + 1)
  }

  censusLine(TAG, [
    `walked ${runtime.length} runtime file(s) under src/ against ${corpus.length} spec(s)`,
    `mapped ${classes.get('mapped') ?? 0}, core ${classes.get('core') ?? 0}, unmapped ${classes.get('unmapped') ?? 0} (must be 0)`,
    `${CORE_PATHS.length} core path(s) (${NARROWER_THAN_CORE.length} file(s) narrowed out of them) and ${HARNESS_PATHS.length} harness path(s) declared`,
    `the detector is proved on every run by ${canaryCensus(CANARIES)}`,
    'not covered: src/**/*.md (manual prose ships through a generated payload no spec asserts); ' +
      'whether a mapped tier is the RIGHT tier — that stays a review question',
  ])

  return { ok: findings.length === 0, report: findings.length === 0 ? '' : formatReport(findings) }
}

if (import.meta.main) {
  try {
    const outcome = runSpecMappingCoverage()
    if (!outcome.ok) {
      printStderr(outcome.report)
      process.exit(1)
    }
    console.log('✓ Spec Mapping Coverage — every runtime file selects a spec or is declared core')
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    printStderr(`${CHECK} failed: ${message}`)
    process.exit(2)
  }
}
