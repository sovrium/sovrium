/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The environment every git the scripts start runs in: no lazy fetch.
 *
 * This repository's clones are partial (`blob:none`, a promisor remote) and
 * `git gc --auto` repacks in the background. While it repacks, an object that
 * is there can be unreadable for a moment, and git then tries to fetch it from
 * the promisor over ssh: one such fetch held a commit for 1 h 38 min, and the
 * same race made `git merge-base HEAD main` fail on "Could not read" a commit
 * that was on `main` all along. With `GIT_NO_LAZY_FETCH=1` git fails at once
 * instead of fetching, and a re-run reads the object.
 *
 * The cost: a blob this clone never fetched (an old branch's file) is an error
 * too, never a download. A caller who wants the fetch sets
 * `GIT_NO_LAZY_FETCH=0` in its own environment, which is kept as given.
 */

/** The variable, and the value the scripts give it when the caller gave none. */
export const NO_LAZY_FETCH = { name: 'GIT_NO_LAZY_FETCH', value: '1' } as const

/** `env` with lazy fetching off, unless `env` already says otherwise. Pure. */
export const withNoLazyFetch = <V extends string | undefined>(
  env: Readonly<Record<string, V>>
): Record<string, V | string> => ({
  ...env,
  [NO_LAZY_FETCH.name]: env[NO_LAZY_FETCH.name] ?? NO_LAZY_FETCH.value,
})
