/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Dependency Audit gate — standalone CLI front door.
 *
 * ## Why this file exists
 *
 * The gate itself is `runDependencyAudit` (`scripts/lib/dependency-audit.ts`):
 * one scanner per lockfile scope — `bun audit --json` for the root and `desktop/`
 * npm lockfiles, `cargo audit --json` for `desktop/src-tauri/Cargo.lock` — each
 * filtered against its own committed baseline (`.audit-ignore`,
 * `desktop/.audit-ignore`, `desktop/src-tauri/.audit-ignore`).
 * It is an Effect consumed in-process by `scripts/quality/check-quality.ts` and had no
 * command-line entry point, so CI — which deliberately invokes the individual
 * quality targets rather than `bun run quality` — could not call it and never
 * did. `bun run audit` is NOT equivalent: it is plain `bun audit`, which knows
 * nothing about the baseline and fails on all 50+ tolerated advisories.
 *
 * This shim adds no policy. It runs the same Effect with the same layers and
 * maps its `CheckResult.success` onto the process exit code.
 *
 * ## Silent-success mode — READ THIS BEFORE TRUSTING A GREEN
 *
 * `runDependencyAudit` deliberately fails OPEN when `bun audit` produces no
 * parsable JSON (registry unreachable / offline): it logs a `skip` and returns
 * `success: true`. That is the right call for a laptop on a train; it is the
 * WRONG call on a CI runner whose egress is an IPv4 allowlist, where an
 * unreachable registry would mean the supply-chain gate audited nothing and
 * reported green.
 *
 * The distinction is not visible in the return value — both branches return
 * `success: true` — so the assertion lives in the CI step, which greps this
 * command's output for the two skip messages emitted by those branches
 * ("no parsable audit output" / "could not parse audit output") and fails the
 * build when either appears — from either scope, since both carry the same
 * substrings after their `[<scope>]` label. See `.github/workflows/ci.yml` step "Dependency
 * audit", and the matching load-bearing note in `scripts/lib/dependency-audit.ts`.
 *
 * The Rust scope adds a third fail-open line, for a machine without
 * `cargo-audit`: it carries `CARGO_AUDIT_ABSENT_SENTINEL` ("audited nothing"),
 * which a CI step must grep the same way once its runners carry the scanner.
 *
 * Usage: `bun run scripts/quality/check-dependency-audit.ts`
 */

import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { DEPENDENCY_AUDIT_IDLE_MS, runDependencyAudit } from '../lib/dependency-audit'
import { CommandServiceLive } from '../lib/effect/command-service'
import { FileSystemServiceLive } from '../lib/effect/file-system-service'
import { LoggerServicePretty, defaultLoggerConfig } from '../lib/effect/logger-service'
import { loadAwareBudget, readMachineLoad } from '../lib/load-aware-budget'

const AuditLayer = Layer.mergeAll(
  FileSystemServiceLive,
  CommandServiceLive,
  LoggerServicePretty({ ...defaultLoggerConfig, tag: 'audit' })
)

if (import.meta.main) {
  const result = await Effect.runPromise(
    runDependencyAudit(loadAwareBudget(DEPENDENCY_AUDIT_IDLE_MS, readMachineLoad())).pipe(
      Effect.provide(AuditLayer)
    )
  )
  process.exit(result.success ? 0 : 1)
}
