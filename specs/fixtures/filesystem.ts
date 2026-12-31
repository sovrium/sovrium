/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Filesystem assertions that do not pin a runtime's return value.
 *
 * `fs.promises.access` signals its result by RESOLVING or REJECTING; the resolved value
 * is an implementation detail and the two runtimes disagree on it — Node resolves
 * `undefined`, Bun resolves `null`. A spec written as `.resolves.toBeUndefined()`
 * therefore asserts which runtime it is on rather than whether the file exists, and
 * breaks on the other one.
 *
 * Every other `fs.promises` call these specs use agrees across both runtimes
 * (`writeFile`, `copyFile`, `appendFile`, `chmod`, `rename`, `truncate`, `rm`
 * and plain `mkdir` all resolve `undefined`; `mkdir(recursive)` resolves the
 * first created path on both). `access` is the only divergence, so it is the
 * only thing this module wraps.
 */

import { constants } from 'node:fs'
import { access } from 'node:fs/promises'
import { expect } from '@playwright/test'

/**
 * Assert that `path` exists and is readable.
 *
 * Collapses the promise to a BOOLEAN before asserting, which is what makes the
 * check runtime-neutral: the resolved value is never inspected.
 *
 * Two spellings that do not serve:
 *
 * - `.resolves.not.toThrow()` — the spelling that reads most naturally, and it is
 *   VACUOUS: it passes for a missing file as well as a present one, so it asserts
 *   nothing at all.
 * - `.resolves.toBeDefined()` — discriminates correctly on Bun (`null` is
 *   defined) but FAILS on Node for a file that exists (`undefined` is not), so
 *   it swaps one runtime pin for the opposite one.
 */
export const expectFileExists = async (path: string): Promise<void> => {
  const readable = access(path, constants.R_OK).then(
    () => true,
    () => false
  )
  await expect(readable, `expected ${path} to exist and be readable`).resolves.toBe(true)
}
