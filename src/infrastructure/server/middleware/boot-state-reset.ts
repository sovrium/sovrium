/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Reset every in-process singleton that must not survive a server boot.
 *
 * The E2E harness restarts the server between specs inside ONE Bun process, so
 * a module-level `Map` or counter outlives the server it belongs to and leaks
 * into the next spec. Each reset below carries its own reason; read them before
 * adding another.
 */

import { resetAuditEntries } from '@/infrastructure/audit-log/in-memory-store'
import { resetFormRateLimitState } from '@/infrastructure/forms/form-rate-limiter'
import { resetEcoIndexTrackerAtBoot } from '@/infrastructure/process/eco-index-tracker'
import { resetPageCacheStatsAtBoot } from '@/infrastructure/process/page-cache-telemetry'
import { resetTelemetryEpochAtBoot } from '@/infrastructure/process/telemetry-epoch'

export const resetBootState = (): void => {
  // Clears nothing: every audit entry is a row of the `audit_log` table and
  // none is held in this process. The call is a hook kept in the boot sequence
  // (see its docstring).

  resetAuditEntries()

  // The DB-backed `audit_log` table is DELIBERATELY NOT reset here. The audit
  // history outlives every restart, so nothing at boot removes from it. E2E
  // isolation comes from the database: `specs/fixtures.ts` gives each test a
  // fresh copy of a template database. (`resetAuditEntries()` above is a no-op
  // hook: see its own docstring.)

  // The footprint counters do live in this process: the in-memory grade and
  // page-cache tallies would otherwise leak across E2E spec restarts. The
  // shared epoch is re-stamped FIRST, so both counter sets report an interval
  // that starts at this boot rather than at module load (see
  // infrastructure/process/telemetry-epoch.ts).
  resetTelemetryEpochAtBoot()
  resetEcoIndexTrackerAtBoot()
  resetPageCacheStatsAtBoot()

  // Same boot-reset rationale for the sliding windows that rate-limit public
  // form submissions and guest comments. Without this, a comment rate-limit
  // test that consumed all 5 slots in spec N would leave spec N+1 starting with
  // the budget already exhausted (the same Bun process re-uses the module-level
  // `Map`).
  resetFormRateLimitState()
}
