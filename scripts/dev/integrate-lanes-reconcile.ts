/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `bun run integrate:lanes reconcile [--dry-run]`: the story reconciliation a
 * router runs once, after the last merge and before the one `quality` run
 * (the `integrate-lanes` skill, step 5).
 *
 * It is the release commit's regeneration (`regenerateAndStage` in
 * `scripts/progress/ci-progress-commit.ts`), run on the integration branch and
 * committed there as one `chore(progress):` commit:
 *
 *   1. `bun run progress --no-error --update-stories`, which rewrites the
 *      stories' Status column;
 *   2. `bun run build:docs` then `bun run build:css-assets`, because the
 *      manual payload `embedded-docs-behaviour.generated.ts` EMBEDS the
 *      stories' criteria, and the CSS corpus scans the payload;
 *   3. the Generated Assets Drift check on the staged tree.
 *
 * Why one list, borrowed: running step 1 alone leaves the docs payload stale, and `quality` goes
 * red at Drift Checks after its whole earlier half has run. The story rewrite and the payloads are
 * one change; this verb reuses the release job's list rather than keeping a second one that would
 * drift from it.
 *
 * Refused, before anything runs: a branch that is not `chore/integrate-*`, a
 * merge in progress, uncommitted tracked changes (so the commit carries the
 * regeneration and nothing else).
 */

import * as Effect from 'effect/Effect'
import { printJournal, printJournalError, printLine } from '@/infrastructure/logging/cli-output'
import { gitProbe, gitStrict } from '../lib/lane-gates'
import { REGENERATE, liveRunner, regenerateAndStage, type Io } from '../progress/ci-progress-commit'

const TAG = 'integrate'
const INTEGRATION_BRANCH = /^chore\/integrate-[a-z0-9][a-z0-9-]*$/

export const RECONCILE_MESSAGE =
  'chore(progress): reconcile story statuses and regenerate the manual payloads'

const refuse = (message: string) =>
  Effect.sync(() => {
    printJournalError(TAG, message)
    return 1
  })

/** Why the tree may not be reconciled now, or `undefined` when it may. */
export const reconcileRefusal = (cwd: string) =>
  Effect.gen(function* () {
    const branch = (yield* gitStrict(['rev-parse', '--abbrev-ref', 'HEAD'], cwd)).trim()
    if (!INTEGRATION_BRANCH.test(branch))
      return `refusing: ${branch} is not a chore/integrate-* branch`
    if ((yield* gitProbe(['rev-parse', '--verify', '--quiet', 'MERGE_HEAD'], cwd)) !== undefined)
      return 'refusing: a merge is in progress; conclude it with git merge --continue'
    const dirty = (yield* gitStrict(['status', '--porcelain', '--untracked-files=no'], cwd)).trim()
    if (dirty !== '')
      return 'refusing: uncommitted tracked changes (commit them first; never stash)'
    return undefined
  })

export const reconcile = (
  cwd: string,
  dryRun: boolean,
  io: Io = { cwd, run: liveRunner, log: printLine }
) =>
  Effect.gen(function* () {
    const refusal = yield* reconcileRefusal(cwd)
    if (refusal !== undefined) return yield* refuse(refusal)
    if (dryRun) {
      for (const argv of REGENERATE) printLine(`  (${cwd}) ${argv.join(' ')}`)
      printLine(`  (${cwd}) bun run scripts/drift/check-generated-assets-drift.ts`)
      printLine(`  (${cwd}) git commit -m '${RECONCILE_MESSAGE}'`)
      printLine('Dry run: nothing changed.')
      return 0
    }
    const staged = yield* Effect.tryPromise({
      try: () => regenerateAndStage(io),
      catch: (error) => (error instanceof Error ? error.message : String(error)),
    }).pipe(Effect.catch((message: string) => refuse(message).pipe(Effect.as(undefined))))
    if (staged === undefined) return 1
    if (staged.length === 0) {
      printJournal(TAG, 'Reconciled: the stories and the payloads were already current.')
      return 0
    }
    const committed = yield* Effect.tryPromise({
      try: () => io.run(['git', 'commit', '-m', RECONCILE_MESSAGE], { cwd }),
      catch: (error) => String(error),
    }).pipe(
      Effect.catch((message: string) => Effect.succeed({ code: 1, stdout: '', stderr: message }))
    )
    if (committed.code !== 0) return yield* refuse(`git commit failed:\n${committed.stderr}`)
    printJournal(
      TAG,
      `Reconciled ${String(staged.length)} file(s) in one commit: ${RECONCILE_MESSAGE}`
    )
    return 0
  })
