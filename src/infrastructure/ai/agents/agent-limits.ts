/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Per-agent operational limits enforcement.
 *
 * Backs `specs/ai/agents/limits.spec.ts`. An agent declares optional
 * `limits` ({ maxActionsPerMinute, maxTokensPerDay, maxConcurrentTasks });
 * any omitted field falls back to a system default. This module owns the
 * runtime accounting:
 *
 *  - {@link resolveAgentLimits}    — merge declared limits with defaults.
 *  - {@link checkActionRateLimit}  — sliding-window action counter.
 *  - {@link acquireConcurrencySlot}/{@link releaseConcurrencySlot}
 *                                    — in-flight task counter.
 *
 * Both are process-local by nature: a minute window and work in flight end
 * with the process. The daily token budget (`maxTokensPerDay`) is NOT counted
 * here: it is stored in `system.ai_agent_daily_usage`, so a restart and a
 * second process on the same database read the same figure
 * (`agent-daily-budget.ts`, `AgentGuardLive`).
 *
 * The action counter composes the shared `createSlidingWindowLimiter()`
 * primitive, exactly like `agent-rate-limit.ts` and `webhook-rate-limit.ts`;
 * concurrency stays bespoke, being a semaphore over an integer, not a window.
 */

import { createSlidingWindowLimiter } from '@/infrastructure/process/sliding-window-limiter'
import type { LimitCheckOptions } from './agent-rate-limit'

// ── Sliding-window action counter (maxActionsPerMinute) ─────────────────────

/** Sliding-window length for the per-agent action limiter (ms). */
const ACTION_WINDOW_MS = 60_000

const actionLimiter = createSlidingWindowLimiter()

/**
 * Record an action attempt and decide whether the agent has exceeded its
 * `maxActionsPerMinute` budget. A `queued` decision does NOT consume a slot —
 * the window only tracks the actions that actually ran.
 */
export const checkActionRateLimit = (
  agentName: string,
  maxActionsPerMinute: number,
  options: LimitCheckOptions = {}
): { readonly queued: boolean } => {
  const config = { windowMs: ACTION_WINDOW_MS, maxRequests: maxActionsPerMinute }
  if (actionLimiter.isExceeded(agentName, config)) return { queued: true }

  if (options.record !== false) actionLimiter.record(agentName, config)
  return { queued: false }
}

// ── In-flight task counter (maxConcurrentTasks) ─────────────────────────────

const concurrentTasks = new Map<string, number>()

/**
 * Try to claim a concurrency slot. Returns `false` (and claims nothing) when
 * the agent is already at `maxConcurrentTasks`; the caller must then queue.
 */
export const acquireConcurrencySlot = (agentName: string, maxConcurrentTasks: number): boolean => {
  const inFlight = concurrentTasks.get(agentName) ?? 0
  if (inFlight >= maxConcurrentTasks) return false
  concurrentTasks.set(agentName, inFlight + 1)
  return true
}

/** Release a previously-acquired concurrency slot. */
export const releaseConcurrencySlot = (agentName: string): void => {
  const inFlight = concurrentTasks.get(agentName) ?? 0
  concurrentTasks.set(agentName, Math.max(0, inFlight - 1))
}
