/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Fixtures directory module.
 *
 * Specs do NOT import through this file. `@/specs/fixtures` resolves to the
 * sibling `specs/fixtures.ts` (a file wins over a directory of the same name),
 * and that module is the one import surface: the Playwright `test`/`expect`
 * plus every helper a spec uses. A helper that only fixtures need is imported
 * from its defining module (`./server`, `./cli`, `./database`, ...).
 *
 * Only the shared type vocabulary lives here.
 */

export type * from './types'
