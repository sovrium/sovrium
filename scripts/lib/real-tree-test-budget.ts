/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The timeout for a unit test that walks the REAL repository tree.
 *
 * A test of that class — it walks `src/`, `specs/`, `docs/` or the whole
 * checkout, lints or type-reads real files, or runs a real gate end to end —
 * costs whatever the tree costs, and its wall time is that work divided by the
 * cores it is left. On CI those cores are shared: the `TypeCheck & Unit Tests`
 * job runs on one 8-vCPU runner beside Lint, the Desktop check and the E2E
 * shards, all started at t=0. Bun's 5 s default is sized for a pure function,
 * and an ad-hoc literal would be sized off one local reading.
 *
 * **One budget for the whole class, deliberately generous: it is a hang
 * catcher, not a performance assertion.** A real-tree test that is genuinely
 * slow is a finding for its gate, measured by the gate's own `Passed in …`
 * journal line, never by this timeout. Nothing retries: a test that times out
 * at two minutes has hung. A pure-function test in the same file keeps Bun's
 * default — only the tests that touch the tree take this budget.
 *
 * Usage: `test('… the real tree …', () => { … }, REAL_TREE_TEST_TIMEOUT_MS)`.
 */
export const REAL_TREE_TEST_TIMEOUT_MS = 120_000
