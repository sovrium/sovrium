/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The ONE definition of "enough E2E tests ran", read by the CI floor gate
 * (`scripts/quality/check-e2e-ran.ts`) and by the reader of a local
 * regression run (`scripts/release/regression-log.ts`).
 *
 * Two numbers, because one absolute number cannot survive a fold of several
 * regression tests into one: a fold that went deeper than the floor would fail
 * every E2E job. So the CI sweep is held against the count `playwright --list`
 * reports for the SAME grep in the SAME job, and an absolute minimum stays as the
 * backstop for the case where listing itself has gone blind.
 *
 * SHARD-AWARE. CI runs the sweep as shard `n/m` (two shards; each runs the
 * file list scripts/test/e2e-shard-list.ts deals it, through `--test-list`),
 * and each shard is held against its OWN `--list` count. The two absolute
 * numbers are per WHOLE suite, so a shard gets its share of them:
 * `ceil(floor / m)`. A shard's listed count is not exactly half (the split is
 * by file), which is why the share applies to the absolute numbers only and
 * never replaces the listed ratio.
 */

/**
 * The share of the listed tests that must execute. Executed is lower than
 * listed only by runtime self-skips (a sandbox spec without its secrets, the
 * @packaging tier without a binary), measured well under 10%.
 */
export const E2E_LISTED_RATIO = 0.85

/**
 * The absolute backstop: whatever `--list` says, a full sweep that executed
 * fewer than this is broken. Far under the post-fold ~1,270 so a legitimate
 * fold never trips it; far over anything a misconfigured testDir, grep or
 * globalSetup produces.
 */
export const E2E_ABSOLUTE_FLOOR = 500

/**
 * The floor used when no listed count is given (local runs, older callers).
 * Kept at the historical 900 — every pre-fold sweep clears it.
 */
export const E2E_FULL_SUITE_FLOOR = 900

/** `n/m` → `{ index: n, total: m }` with 1 ≤ n ≤ m, else `undefined`. */
export const parseShard = (
  value: string | undefined
): { readonly index: number; readonly total: number } | undefined => {
  const m = /^(\d+)\/(\d+)$/.exec(value?.trim() ?? '')
  if (m?.[1] === undefined || m[2] === undefined) return undefined
  const index = Number(m[1])
  const total = Number(m[2])
  return index >= 1 && total >= 1 && index <= total ? { index, total } : undefined
}

/**
 * The effective floor for a sweep whose `--list` reported `listed` tests.
 * `shards` is the `m` of `--shard=n/m` (1 for an unsharded run): the absolute
 * numbers are shared out between the shards, the listed ratio is not.
 */
export const floorForListed = (listed: number | undefined, shards = 1): number => {
  const share = (floor: number): number =>
    Number.isInteger(shards) && shards > 1 ? Math.ceil(floor / shards) : floor
  return listed === undefined || !Number.isFinite(listed) || listed <= 0
    ? share(E2E_FULL_SUITE_FLOOR)
    : Math.max(share(E2E_ABSOLUTE_FLOOR), Math.ceil(E2E_LISTED_RATIO * listed))
}
