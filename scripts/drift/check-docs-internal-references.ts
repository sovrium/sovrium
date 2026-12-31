#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Docs Internal Reference Drift — no file of PUBLIC PROSE (the manual's
 * `*.docs.md` fragments and `src/docs/**` articles, and the Agent Skills'
 * `SKILL.md` and `references/`) carries an internal
 * reference.
 *
 * ## Why this check exists
 *
 * This prose is read from the binary (`sovrium docs`), by someone who has no
 * checkout: a `DEC-NNN`, a user-story or spec id, or a self-hosted forge written into
 * a fragment points at something they cannot open.
 *
 * Selection is `isPublicProsePath` (`scripts/lib/docs-corpus.ts`) and the
 * per-file verdict is `findPublicProseLeaks`
 * (`scripts/lib/public-prose-references.ts`).
 *
 * ENFORCING, no baseline, no ignore list: the fix is the sentence, rewritten
 * for a stranger. Skip flag: `--skip-docs-internal-references`.
 */

import { printStderr } from '@/infrastructure/logging/cli-output'
import { canaryCensus, runCanaries, type Canary } from '../lib/drift/canaries'
import { assertFloor, censusLine } from '../lib/drift/floors'
import { REPO_ROOT } from '../lib/drift/walk'
import { checkPublicProseTree, findPublicProseLeaks } from '../lib/public-prose-references'
import type { DriftOutcome } from '../lib/drift-types'

/** One public-prose file, repository-relative, with its text. */
export interface ProseFile {
  readonly path: string
  readonly text: string
}

/** The check's whole predicate, shared with the canaries. Pure. */
export const hasProseLeak = (file: ProseFile): boolean =>
  findPublicProseLeaks(file.path, file.text).length > 0

export const DOCS_INTERNAL_REFERENCE_CANARIES: readonly Canary<ProseFile>[] = [
  {
    name: 'decision record in a fragment',
    input: { path: 'src/cli/commands/start.docs.md', text: 'See DEC-001 for why.\n' },
    expect: 'flag',
    why: 'A decision-record id in a manual fragment no longer reads as a leak, so it ships in the manual.',
  },
  {
    name: 'architecture decision record in an article',
    input: { path: 'src/docs/guides/a.md', text: 'The reason is in ADR-035.\n' },
    expect: 'flag',
    why: 'An ADR id in public prose no longer reads as a leak, so a dead reference ships in the manual.',
  },
  {
    name: 'self-hosted forge in a skill reference',
    input: {
      path: 'src/skills/x/references/y.md',
      // Assembled, so that this file does not spell the shape it refuses.
      text: ['Clone it from git', 'zz-canary', 'com first.\n'].join('.'),
    },
    expect: 'flag',
    why: 'A self-hosted forge is no longer refused in public prose.',
  },
  {
    name: 'clean prose',
    input: { path: 'src/cli/commands/start.docs.md', text: '# Start\n\nBoots the app.\n' },
    expect: 'silent',
    why: 'Every fragment now reads as a leak, so the gate would fail a clean manual.',
  },
]

/** Turn the tree report into the gate's verdict. Pure. */
export const evaluateDocsInternalReferences = (report: {
  readonly files: readonly string[]
  readonly leaks: readonly string[]
}): DriftOutcome =>
  report.leaks.length === 0
    ? {
        ok: true,
        report: `Docs Internal Reference Drift: ${report.files.length} public-prose file(s), no internal reference.`,
      }
    : {
        ok: false,
        report: [
          `Docs Internal Reference Drift: ${report.leaks.length} leak(s) in public prose:`,
          '',
          ...report.leaks.map((leak) => `  ${leak}`),
          '',
          '  These files ship verbatim inside the binary. A decision,',
          '  architecture-decision, user-story or spec id, or the host of a self-hosted forge,',
          '  points at something a stranger cannot read. Rewrite the sentence;',
          '  there is no exemption list.',
        ].join('\n'),
      }

export const runDocsInternalReferences = (): DriftOutcome => {
  runCanaries('check-docs-internal-references', DOCS_INTERNAL_REFERENCE_CANARIES, hasProseLeak)
  const report = checkPublicProseTree(REPO_ROOT)
  assertFloor({
    check: 'check-docs-internal-references',
    name: 'public-prose file(s) under src/',
    actual: report.files.length,
    min: 200,
    why: 'The public-prose walk collapsed (a root moved or isPublicProsePath stopped matching), so "no leak" would mean "read nothing".',
  })
  censusLine('Docs Internal Reference Drift', [
    `${report.files.length} public-prose file(s) read (isPublicProsePath)`,
    canaryCensus(DOCS_INTERNAL_REFERENCE_CANARIES),
    'not covered: strings inside .ts/.tsx (Comment Internal-Id Drift owns those)',
  ])
  return evaluateDocsInternalReferences(report)
}

if (import.meta.main) {
  const outcome = runDocsInternalReferences()
  if (!outcome.ok) {
    printStderr(outcome.report)
    process.exit(1)
  }
  console.log(outcome.report)
}
