/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The time budget of a release-range `git log` walk, split out of
 * `analyze-commits.ts` (which sits on its `File Size Ceilings` row). That
 * script runs its two walks (messages, and `--name-only` paths) side by side,
 * each under this budget.
 */

import { loadAwareBudgetMs, readMachineLoad } from '../lib/load-aware-budget'

/**
 * `git log` over a release range, with or without `--name-only`: an IDLE budget,
 * stretched by the machine load read when the walk starts
 * (`scripts/lib/load-aware-budget.ts`), like every other limit the quality gate
 * runs under.
 *
 * A local `git log` is a "seconds, not minutes" operation, but this repository's
 * own history sets the floor higher than that intuition suggests: the single
 * squashed `vendor/bun` import (ADR-031) emits over 1 MiB of `--name-only`
 * output by itself, and a release range spanning a long-lived branch carries
 * many such commits. On a partial clone (`blob:none`) a `--name-only` walk of
 * ten thousand commits costs over a minute of single-threaded CPU. 150 s is
 * about twice that: a runaway-catcher (a git that hangs dies), not a coin toss
 * on a slow-but-correct walk. Re-measure with `/usr/bin/time -p git log
 * <tag>..HEAD --name-only --format=%x00%h >/dev/null` (read `user`, not `real`)
 * before lowering it.
 */
const GIT_LOG_IDLE_TIMEOUT_MS = 150_000

/** The log walk's budget for a walk starting NOW. */
export const gitLogTimeoutMs = (): number =>
  loadAwareBudgetMs(GIT_LOG_IDLE_TIMEOUT_MS, readMachineLoad())
