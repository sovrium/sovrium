#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Public Changelog Scope Drift — the release's scope check, run at MERGE time.
 *
 * `analyze-commits.ts --dry-run` stops a release on any `- **scope**:` line of the
 * changelog that `PUBLIC_SCOPES` does not hold — but only the release job and
 * someone running the dry run ever see it, and by then the commits are history.
 *
 * So this check generates the SAME public changelog the release would (the pending
 * commits since the last release tag, through `analyze()`), and compares its
 * scopes with the SAME allowlist (`scripts/release/public-scopes.ts`). It runs
 * inside the Global Drift Check, so an invented scope fails before the merge —
 * while the fix is still one word in the allowlist or a re-scoped commit.
 *
 * Abstains, loudly, when no release baseline exists in this checkout (a depth-1 CI
 * clone, a shallow primary): `analyze()` refuses rather than guesses there, and so
 * does this. The release job still runs the dry run itself.
 *
 * Not covered: the prose pre-flight (internal ids) — that is
 * `analyze-commits --dry-run`'s other half and `Comment Internal-Id Drift`'s.
 */

import { join } from 'node:path'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { canaryCensus, runCanaries, type Canary } from '../lib/drift/canaries'
import { assertFloor } from '../lib/drift/floors'
import { scopeNote } from '../lib/tool-output'
import {
  analyze,
  createRealGitAdapter,
  ReleaseBaselineError,
  unknownChangelogScopes,
  type GitAdapter,
} from '../release/analyze-commits'
import { PUBLIC_SCOPES } from '../release/public-scopes'
import type { DriftOutcome } from '../lib/drift-types'

const REPO_ROOT = join(import.meta.dir, '..', '..')

/** The module that owns the allowlist, repo-relative. */
const ALLOWLIST_PATH = 'scripts/release/public-scopes.ts'

/**
 * The list only grows (no ratchet-down rule, see
 * `public-changelog-scopes.test.ts`), so a smaller one was truncated by an edit.
 */
export const MIN_ALLOWLIST_NAMES = 200

interface CanaryInput {
  readonly changelog: string
  readonly allowlist: readonly string[]
}

export const CANARIES: readonly Canary<CanaryInput>[] = [
  {
    name: 'an invented scope',
    input: { changelog: '- **console**: page the run history\n', allowlist: ['admin', 'tables'] },
    expect: 'flag',
    why: 'an invented scope passes, so the release refuses it only after the cut started',
  },
  {
    name: 'an admitted scope',
    input: { changelog: '- **tables**: sort by two columns\n', allowlist: ['admin', 'tables'] },
    expect: 'silent',
    why: 'an allowlisted scope is flagged, so the check fails every release',
  },
  {
    name: 'an unscoped line',
    input: { changelog: '- sort by two columns\n', allowlist: ['tables'] },
    expect: 'silent',
    why: 'a line without a scope reads as one, a grammar the release does not share',
  },
]

/** Allowlist + the pending public changelog, or the reason there is none. */
export const runPublicChangelogScopeDrift = async (
  git: GitAdapter = createRealGitAdapter(REPO_ROOT),
  allowlist: readonly string[] = PUBLIC_SCOPES
): Promise<DriftOutcome> => {
  runCanaries(
    'check-public-changelog-scopes',
    CANARIES,
    ({ changelog, allowlist }) => unknownChangelogScopes(changelog, allowlist).length > 0
  )

  assertFloor({
    check: 'check-public-changelog-scopes',
    name: `PUBLIC_SCOPES name(s) in ${ALLOWLIST_PATH}`,
    actual: allowlist.length,
    min: MIN_ALLOWLIST_NAMES,
    why: 'The allowlist only grows, so a smaller one was truncated by an edit.',
  })

  const result = await analyze(git).catch((error: unknown) => {
    if (error instanceof ReleaseBaselineError) return error
    throw error
  })
  if (result instanceof ReleaseBaselineError) {
    scopeNote(
      'public-changelog-scopes',
      `Public Changelog Scope Drift scope — ABSTAINED: no release baseline in this ` +
        `checkout; ${canaryCensus(CANARIES)}.`
    )
    return {
      ok: true,
      report:
        'Public Changelog Scope Drift — abstained: no release baseline in this checkout ' +
        `(${result.message.split('\n')[0]}). Run analyze-commits --dry-run on a full clone.`,
    }
  }

  const unknown = unknownChangelogScopes(result.changelog, allowlist)
  scopeNote(
    'public-changelog-scopes',
    `Public Changelog Scope Drift scope — ${result.publicCommitCount} public commit(s) since ` +
      `${result.baselineRef ?? 'the first commit'} against ${allowlist.length} allowlisted ` +
      `name(s); ${canaryCensus(CANARIES)}; not covered: the prose pre-flight.`
  )

  if (unknown.length === 0) {
    return {
      ok: true,
      report:
        `Public Changelog Scope Drift — every scope of the pending public changelog ` +
        `(${result.publicCommitCount} public commit(s)) is in PUBLIC_SCOPES.`,
    }
  }
  return {
    ok: false,
    report: [
      `Public Changelog Scope Drift — ${unknown.length} scope(s) of the pending public ` +
        'changelog are not in PUBLIC_SCOPES, so the release would stop:',
      ...unknown.map((scope) => `  ${scope}`),
      'A genuine public engine area: add it to PUBLIC_SCOPES in ' +
        `${ALLOWLIST_PATH}, with its reason in the comment above the array.`,
      'Anything else (a project, a customer, a tooling word): re-scope the commit by ' +
        'engine area while it is still on its lane branch.',
    ].join('\n'),
  }
}

if (import.meta.main) {
  try {
    const outcome = await runPublicChangelogScopeDrift()
    if (!outcome.ok) {
      printStderr(outcome.report)
      process.exit(1)
    }
    console.log(outcome.report)
  } catch (error: unknown) {
    printStderr(
      `check-public-changelog-scopes failed: ${error instanceof Error ? error.message : String(error)}`
    )
    process.exit(2)
  }
}
